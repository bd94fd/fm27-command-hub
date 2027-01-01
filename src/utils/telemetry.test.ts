import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { parseSync } from 'oxc-parser';
import { USAGE_FEATURES, USAGE_SECTIONS, USAGE_TRANSPORTS } from '../types/usageSignals.ts';
import { POSTHOG_PROPERTY_DENYLIST } from './posthogPrivacy.ts';
import { scrubSentryEvent, scrubSentrySpan } from './sentryEventScrubber.ts';
import {
  captureEvent,
  captureException,
  classifyAiFailure,
  classifyClientErrorKind,
  createClientSentryAdapter,
  DEFAULT_POSTHOG_HOST,
  initClientTelemetry,
  initTelemetry,
  installUsageSignalTelemetryBridge,
  normalizeEnvValue,
  normalizeSentryRelease,
  reportWorkflowFailure,
  resetTelemetryStateForTests,
  runTrackedReportExport,
  SENTRY_QUEUE_LIMIT,
  type AnalyticsEventName,
  type PostHogEventLike,
  type PostHogInitOptions,
  type SentryCaptureContext,
  type SentryInitOptions,
} from './telemetry.ts';
import {
  ANALYTICS_EVENT_CATALOG,
  isAllowListedAnalyticsEvent,
  sanitizeAnalyticsProperties,
} from './telemetryCatalog.ts';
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
  SESSION_STARTED_STORAGE_KEY,
  trackFmSaveImported,
  trackSessionStarted,
  trackSquadViewImported,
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
    assert.equal(call.options.capture_performance, false);
    assert.equal(call.options.enable_heatmaps, false);
    assert.equal(call.options.disable_session_recording, true);
    assert.equal(call.options.disable_external_dependency_loading, true);
    assert.equal(call.options.advanced_disable_flags, true);
    assert.equal(call.options.advanced_disable_feature_flags, true);
    assert.equal(call.options.advanced_disable_decide, true);
    assert.equal(call.options.persistence, 'sessionStorage');
    assert.equal(call.options.person_profiles, 'never');
    assert.equal(call.options.capture_exceptions, false);
    assert.deepEqual(call.options.property_denylist, [...POSTHOG_PROPERTY_DENYLIST]);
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

    // Event without $current_url still receives $geoip_disable: true while preserving allow-listed properties
    const cleanEvent = { event: 'feature_opened', properties: { feature: 'save_import' } };
    assert.deepEqual(capturedOptions.before_send(cleanEvent), {
      event: 'feature_opened',
      properties: { feature: 'save_import', $geoip_disable: true },
    });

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

  test('R453: PostHog before_send scrubs $referrer and drops events on ?share= links, and captureException never queues or sends in ?share= mode', async () => {
    let capturedPostHogOptions: PostHogInitOptions | undefined;
    const sentryCalls: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];
    let sentryLoads = 0;
    let posthogLoads = 0;
    const mockLocation = { pathname: '/hub', search: '?share=readonly_token_123' };

    Object.defineProperty(globalThis, 'window', {
      value: { location: mockLocation },
      configurable: true,
      writable: true,
    });

    // Pre-init crash during ?share= mode must NOT be queued for later flush
    captureException(new Error('pre-init share crash'), { scope: 'SharedView' });

    const loaders = {
      loadSentry: async () => {
        sentryLoads += 1;
        return {
          init: () => {},
          captureException: (exception: unknown, context?: SentryCaptureContext) => {
            sentryCalls.push({ exception, context });
          },
        };
      },
      loadPostHog: async () => {
        posthogLoads += 1;
        return {
          init: (_key: string, options?: PostHogInitOptions) => {
            capturedPostHogOptions = options;
          },
        };
      },
    };
    const config = {
      sentryDsn: 'https://public@o123.ingest.sentry.io/456',
      posthogKey: 'phc_share_guard_key',
    };

    // R835: initTelemetry during ?share= mode skips loading both SDKs
    const shareInitResult = await initTelemetry(config, loaders);
    assert.deepEqual(shareInitResult, { sentry: false, posthog: false });
    assert.equal(sentryLoads, 0);
    assert.equal(posthogLoads, 0);

    // Leaving ?share= mode allows normal initialization (and never flushes the earlier share crash)
    mockLocation.search = '';
    const result = await initTelemetry(config, loaders);
    assert.deepEqual(result, { sentry: true, posthog: true });
    assert.ok(capturedPostHogOptions?.before_send);
    assert.equal(sentryCalls.length, 0);

    // Re-entering ?share= mode after init: captureException must NOT send and PostHog before_send drops events
    mockLocation.search = '?share=readonly_token_123';
    captureException(new Error('post-init share crash'), { scope: 'SharedView' });
    assert.equal(sentryCalls.length, 0);

    const shareEvent = {
      event: 'section_viewed',
      properties: {
        section: 'squad',
        $current_url: 'https://hub.example.com/?share=readonly_token_123#top',
        $referrer:
          'https://mail.example.com/Users/bob/career.fm/?share=readonly_token_123&token=abc#ref',
      },
    };
    assert.equal(capturedPostHogOptions.before_send(shareEvent), null);

    // Leaving ?share= mode -> PostHog before_send allows events, sanitizes $current_url, and strips $referrer
    mockLocation.search = '';
    const scrubbed = capturedPostHogOptions.before_send(shareEvent);
    assert.ok(scrubbed?.properties);
    assert.equal(scrubbed.properties.$current_url, 'https://hub.example.com/');
    assert.equal(Object.hasOwn(scrubbed.properties, '$referrer'), false);

    // Leaving ?share= mode -> captureException works normally (and still never flushed the earlier share crash)
    captureException(new Error('normal hub crash'), { scope: 'Squad' });
    assert.equal(sentryCalls.length, 1);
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
    assert.deepEqual(captured[1], {
      event: 'campaign_backup_exported',
      properties: { app_version: '1.0.0' },
    });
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
      { event: 'fm_save_imported', properties: { transport: 'phone', app_version: '1.0.0' } },
      { event: 'match_logged', properties: { source: 'MANUAL', app_version: '1.0.0' } },
      { event: 'campaign_backup_exported', properties: { app_version: '1.0.0' } },
    ]);
  });

  test('captureEvent evicts oldest pre-init events once the queue exceeds USAGE_QUEUE_LIMIT', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const totalEvents = USAGE_QUEUE_LIMIT + 5;

    for (let i = 1; i <= totalEvents; i += 1) {
      captureEvent('fm_save_imported', { transport: 'phone', warning_count: i });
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
    assert.deepEqual(captured[0], {
      event: 'fm_save_imported',
      properties: { transport: 'phone', warning_count: 6, app_version: '1.0.0' },
    });
    assert.deepEqual(captured[USAGE_QUEUE_LIMIT - 1], {
      event: 'fm_save_imported',
      properties: { transport: 'phone', warning_count: totalEvents, app_version: '1.0.0' },
    });
  });

  test('pre-init opt-out clears buffered PostHog events immediately and does not queue while opted out', async () => {
    const captured: string[] = [];

    captureEvent('sample_club_load_started');
    setUsageSignalsEnabled(false);
    captureEvent('all_data_cleared');

    // Re-enabling later must not resurrect events queued before opting out
    setUsageSignalsEnabled(true);
    captureEvent('campaign_backup_exported');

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
    assert.deepEqual(captured, ['campaign_backup_exported']);
  });

  test('unconfigured PostHog clears buffered events and stops queuing further pre-init events', async () => {
    const captured: string[] = [];

    captureEvent('sample_club_load_started');
    const clientResult = await initClientTelemetry();
    assert.deepEqual(clientResult, { sentry: false, posthog: false });

    // Further events after PostHog was marked unavailable must not be buffered
    captureEvent('campaign_backup_exported');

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
    captureEvent('sample_club_load_started');
    const sentryOnly = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      { loadSentry: async () => ({ init: () => {} }) },
    );
    assert.deepEqual(sentryOnly, { sentry: true, posthog: false });
    captureEvent('campaign_backup_exported');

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

    captureEvent('sample_club_load_started');
    captureEvent('campaign_backup_restore_failed');
    captureEvent('all_data_cleared');
    captureEvent('campaign_backup_exported');

    const result = await initTelemetry(
      { posthogKey: 'phc_resilient_flush' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event) => {
            if (event === 'campaign_backup_restore_failed') {
              throw new Error('flush error');
            }
            captured.push(event);
            if (event === 'all_data_cleared') {
              setUsageSignalsEnabled(false);
            }
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.deepEqual(captured, ['sample_club_load_started', 'all_data_cleared']);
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
    assert.equal(Object.hasOwn(entry.context?.tags ?? {}, 'clubName'), false);
    assert.equal(Object.hasOwn(entry.context?.tags ?? {}, 'playerName'), false);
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
                  context_line: 'const key = "AIzaSySecretContextLineKey1234567890";',
                  vars: {
                    prompt: 'private tactical prompt',
                    apiKey: 'secret-frame-var',
                    stage: 'decode',
                  },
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
        data: { message: 'private request body', players: [{ name: 'John Smith' }] },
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
    assert.doesNotMatch(serialized, /private tactical prompt/);
    assert.doesNotMatch(serialized, /secret-frame-var/);
    assert.doesNotMatch(serialized, /private request body/);
    assert.equal('user' in (scrubbed as Record<string, unknown>), false);
    assert.equal(scrubbed.request.url, 'https://hub.example.com/squad');
    assert.equal('headers' in scrubbed.request, false);
    assert.equal('cookies' in scrubbed.request, false);
    assert.equal('data' in scrubbed.request, false);
    const frameVars = scrubbed.exception.values[0].stacktrace.frames[0].vars as Record<
      string,
      unknown
    >;
    assert.equal(frameVars.prompt, '[omitted]');
    assert.equal(frameVars.apiKey, '[redacted]');
    assert.equal(frameVars.stage, 'decode');

    // Object-shaped breadcrumbs ({ values: [...] }) are scrubbed identically to array breadcrumbs
    const objectBreadcrumbsEvent = capturedOptions.beforeSend({
      breadcrumbs: {
        values: [
          {
            message: 'Loaded auto_save.fm for manager@example.com',
            data: { saveFile: 'auto_save.fm', stage: 'hydrate' },
          },
        ],
      },
    });
    assert.ok(objectBreadcrumbsEvent);
    const serializedObjectBreadcrumbs = JSON.stringify(objectBreadcrumbsEvent);
    assert.doesNotMatch(serializedObjectBreadcrumbs, /auto_save\.fm/);
    assert.doesNotMatch(serializedObjectBreadcrumbs, /manager@example\.com/);

    // Fail-closed: if reading or scrubbing throws, beforeSend drops the event by returning null
    const throwingEvent: Record<string, unknown> = {};
    Object.defineProperty(throwingEvent, 'message', {
      enumerable: true,
      get() {
        throw new Error('getter explosion');
      },
    });
    assert.equal(capturedOptions.beforeSend(throwingEvent), null);
  });

  test('R630: PostHog before_send drops $exception, scrubs all 6 known URL/referrer keys and dynamic *url*/*referrer* query/hash properties, and fails closed', async () => {
    let capturedOptions: PostHogInitOptions | undefined;

    await initTelemetry(
      { posthogKey: 'phc_r630_posthog_key' },
      {
        loadPostHog: async () => ({
          init: (_key, options) => {
            capturedOptions = options;
          },
        }),
      },
    );

    assert.ok(capturedOptions?.before_send);

    // 1. $exception events are dropped immediately even when usage signals are enabled
    assert.equal(
      capturedOptions.before_send({
        event: '$exception',
        properties: {
          $exception_message: 'ResizeObserver loop completed with undelivered notifications.',
          $current_url: 'https://hub.example.com/?tab=squad',
        },
      }),
      null,
    );

    // 2. PostHog referrer keys are stripped while page URL keys + arbitrary *url*/*referrer* keys with ? or # are sanitized
    const rawEvent = {
      event: 'section_viewed',
      properties: {
        section: 'sync',
        $current_url: 'https://hub.example.com/hub?tab=sync&panel=analyst#top',
        $referrer: 'https://ref.example.com/Users/alice/career.fm?utm=1#sec',
        $session_entry_url: 'https://hub.example.com/?tab=sync&panel=analyst',
        $session_entry_referrer: 'https://mail.example.com/inbox?msg=secret#row',
        $initial_current_url: 'https://hub.example.com/start?share=eyJ2IjoxfQ#hash',
        $initial_referrer: 'https://search.example.com/q?club=Arsenal',
        custom_landing_url: 'https://hub.example.com/tactics?preset=4231#pitch',
        previousReferrerPath: 'https://hub.example.com/squad#player-1',
        clean_custom_url: 'https://hub.example.com/clean-path',
        note_with_query: 'keep?this#text',
      },
    };

    const scrubbed = capturedOptions.before_send(rawEvent);
    assert.ok(scrubbed?.properties);
    assert.equal(scrubbed.properties.$current_url, 'https://hub.example.com/hub');
    assert.equal(Object.hasOwn(scrubbed.properties, '$referrer'), false);
    assert.equal(scrubbed.properties.$session_entry_url, 'https://hub.example.com/');
    assert.equal(Object.hasOwn(scrubbed.properties, '$session_entry_referrer'), false);
    assert.equal(scrubbed.properties.$initial_current_url, 'https://hub.example.com/start');
    assert.equal(Object.hasOwn(scrubbed.properties, '$initial_referrer'), false);
    assert.equal(scrubbed.properties.custom_landing_url, 'https://hub.example.com/tactics');
    assert.equal(scrubbed.properties.previousReferrerPath, 'https://hub.example.com/squad');
    assert.equal(scrubbed.properties.clean_custom_url, 'https://hub.example.com/clean-path');
    assert.equal(scrubbed.properties.note_with_query, 'keep?this#text');

    // 3. Clean event with clean arbitrary URL property (no ? or #) gets $geoip_disable: true and keeps properties intact
    const cleanEvent = {
      event: 'feature_opened',
      properties: { feature: 'save_import', custom_url: 'https://hub.example.com/clean' },
    };
    assert.deepEqual(capturedOptions.before_send(cleanEvent), {
      event: 'feature_opened',
      properties: {
        feature: 'save_import',
        custom_url: 'https://hub.example.com/clean',
        $geoip_disable: true,
      },
    });

    // 4. Fail-closed if reading event properties throws
    const poisonedEvent: PostHogEventLike = { event: 'section_viewed' };
    Object.defineProperty(poisonedEvent, 'properties', {
      enumerable: true,
      get() {
        throw new Error('poisoned posthog properties');
      },
    });
    assert.equal(capturedOptions.before_send(poisonedEvent), null);
  });

  test('R630: Sentry beforeSend drops events during ?share= sessions, deletes request.query_string, and scrubs breadcrumb URL fields', async () => {
    let capturedOptions: SentryInitOptions | undefined;
    const mockLocation = { pathname: '/hub', search: '' };

    Object.defineProperty(globalThis, 'window', {
      value: { location: mockLocation },
      configurable: true,
      writable: true,
    });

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

    // Active ?share= session drops Sentry events even with usage signals enabled
    mockLocation.search = '?share=eyJ2IjoxLCJjbHViIjoiQXJzZW5hbCJ9';
    assert.equal(
      capturedOptions.beforeSend({
        message: 'Runtime failure on shared view',
      }),
      null,
    );

    // Leaving ?share= mode allows events and scrubs request.query_string and breadcrumb url/from/to
    mockLocation.search = '';
    const scrubbed = capturedOptions.beforeSend({
      message: 'Navigation error',
      request: {
        url: 'https://hub.example.com/squad?tab=squad&panel=compare#top',
        query_string: 'tab=squad&share=eyJ2IjoxfQ',
        method: 'GET',
      },
      breadcrumbs: [
        {
          category: 'navigation',
          message: 'Navigated',
          data: {
            url: 'https://hub.example.com/api/fm27?token=secret#frag',
            from: 'https://hub.example.com/?tab=sync&panel=analyst#start',
            to: 'https://hub.example.com/squad?share=eyJ2IjoxfQ#detail',
            stage: 'route',
          },
        },
      ],
    });

    assert.ok(scrubbed);
    assert.equal(scrubbed.request.url, 'https://hub.example.com/squad');
    assert.equal('query_string' in scrubbed.request, false);
    const crumbData = scrubbed.breadcrumbs[0].data as Record<string, unknown>;
    assert.equal(crumbData.url, 'https://hub.example.com/api/fm27');
    assert.equal(crumbData.from, 'https://hub.example.com/');
    assert.equal(crumbData.to, 'https://hub.example.com/squad');
    assert.equal(crumbData.stage, 'route');

    // Also verifies object-shaped breadcrumbs ({ values: [...] }) strip query/hash on url/from/to
    const objectCrumbs = capturedOptions.beforeSend({
      breadcrumbs: {
        values: [
          {
            data: {
              from: '/?tab=sync#a',
              to: '/tactics?preset=1#b',
            },
          },
        ],
      },
    });
    assert.ok(objectCrumbs);
    assert.equal(objectCrumbs.breadcrumbs.values[0].data.from, '/');
    assert.equal(objectCrumbs.breadcrumbs.values[0].data.to, '/tactics');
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
        app_version: '1.0.0',
        is_returning_user: false,
        has_existing_save: false,
        days_since_last_visit_bucket: 'first_visit',
        days_since_first_visit_bucket: '0d',
        save_sync_count_bucket: '0',
        is_pwa_standalone: false,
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
        app_version: '1.0.0',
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
        app_version: '1.0.0',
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
        app_version: '1.0.0',
        is_returning_user: true,
        has_existing_save: true,
        days_since_last_visit_bucket: '4_7d',
        days_since_first_visit_bucket: '8_14d',
        save_sync_count_bucket: '2_3',
        is_pwa_standalone: false,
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

  test('R440: allow-listed analytics catalog accepts every new workflow event and strips disallowed keys and invalid values', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r440_catalog_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const newEvents: Array<[AnalyticsEventName, Record<string, unknown> | undefined]> = [
      ['analyst_request_aborted', { reasoning_mode: 'deep_high', stage: 'retry' }],
      [
        'analyst_mode_downgraded',
        {
          from_mode: 'deep_high',
          to_mode: 'fast_lite',
          reason: 'timeout',
          http_status: 504,
          succeeded: true,
        },
      ],
      [
        'analyst_offline_fallback',
        {
          reasoning_mode: 'fast_lite',
          reason: 'rate_limit',
          http_status: 429,
          after_fast_retry: false,
        },
      ],
      [
        'analyst_request_failed',
        {
          reasoning_mode: 'max_xhigh',
          reason: 'http_error',
          http_status: 400,
          after_fast_retry: true,
        },
      ],
      ['ai_match_debrief_requested', { has_tactic_summary: true }],
      ['ai_match_debrief_completed', { flaw_count: 2, recommendation_count: 3, citation_count: 4 }],
      ['ai_match_debrief_incomplete', undefined],
      ['ai_match_debrief_failed', { reason: 'endpoint_not_found', http_status: 404 }],
      ['ai_journey_briefing_requested', { trigger: 'auto', force_refresh: false }],
      ['ai_journey_briefing_completed', { trigger: 'manual', citation_count: 5, action_count: 2 }],
      [
        'ai_journey_briefing_failed',
        { trigger: 'manual', reason: 'server_error', http_status: 500 },
      ],
      ['sample_club_load_started', undefined],
      ['sample_club_loaded', { player_count: 28 }],
      ['sample_club_load_failed', undefined],
      ['sample_club_exited', { reason: 'manual' }],
      ['sample_club_exited', { reason: 'real_import' }],
      ['tactics_slot_updated', { has_player_change: true, has_role_change: false }],
      ['tactics_slots_swapped', undefined],
      ['tactics_best_xi_previewed', undefined],
      ['tactics_best_xi_applied', { filled_slot_count: 11 }],
      ['tactics_slots_reset', { cleared_slot_count: 4 }],
      ['recruitment_case_created', { stage: 'Scouted', interest: 'Very Interested' }],
      [
        'recruitment_case_updated',
        { updated_stage: true, updated_interest: false, updated_notes: true },
      ],
      ['recruitment_case_deleted', undefined],
      ['recruitment_shortlist_created', { initial_player_count: 3 }],
      ['recruitment_shortlist_deleted', { player_count: 3 }],
      ['recruitment_target_toggled', { tracked: true, total_tracked_count: 7 }],
      [
        'recruitment_targets_bulk_toggled',
        { tracked: false, changed_count: 2, total_tracked_count: 5 },
      ],
      ['compare_tray_player_added', { tray_count: 1 }],
      ['compare_tray_player_removed', { tray_count: 0 }],
      ['compare_tray_full_rejected', { tray_count: 4 }],
      ['compare_tray_cleared', { cleared_count: 3 }],
      ['report_exported', { report_kind: 'save_chronicle', format: 'html' }],
      ['report_exported', { report_kind: 'save_chronicle', format: 'markdown' }],
    ];

    for (const [event, properties] of newEvents) {
      assert.equal(isAllowListedAnalyticsEvent(event), true, `${event} must be allow-listed`);
      captureEvent(event, properties as never);
    }

    assert.equal(captured.length, newEvents.length);
    for (let i = 0; i < newEvents.length; i += 1) {
      assert.equal(captured[i].event, newEvents[i][0]);
      assert.deepEqual(captured[i].properties, {
        ...(newEvents[i][1] ?? {}),
        app_version: '1.0.0',
      });
    }

    // Disallowed event name is dropped entirely
    assert.equal(isAllowListedAnalyticsEvent('unlisted_custom_event'), false);
    captureEvent(
      'unlisted_custom_event' as AnalyticsEventName,
      { clubName: 'KVV Zelzate' } as never,
    );
    assert.equal(captured.length, newEvents.length);

    // Unknown/PII keys and invalid types/values are stripped at runtime
    captured.length = 0;
    captureEvent('sample_club_loaded', {
      player_count: 26,
      clubName: 'KVV Zelzate',
      playerName: 'Brian Brobbey',
      managerName: 'Bobby Dean',
      fileName: 'career_2027.fm',
      promptText: 'Should I sell my striker?',
      errorMessage: 'Raw stack trace with secret',
      userId: 'user-1234',
    } as never);
    assert.deepEqual(captured, [
      { event: 'sample_club_loaded', properties: { player_count: 26, app_version: '1.0.0' } },
    ]);

    // Invalid value types/ranges/enums are dropped by sanitizeAnalyticsProperties
    assert.equal(
      sanitizeAnalyticsProperties('sample_club_loaded', { player_count: -1 }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('sample_club_loaded', { player_count: 3.5 }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('sample_club_loaded', { player_count: Number.NaN }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('sample_club_exited', { reason: 'KVV Zelzate' }),
      undefined,
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_slot_updated', {
        has_player_change: 'yes',
        has_role_change: true,
      }),
      { has_role_change: true },
    );
    assert.equal(
      sanitizeAnalyticsProperties('section_viewed', {
        section: 'hub',
        app_version: '1.0.0; DROP TABLE users',
      })?.app_version,
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('section_viewed', {
        section: 'hub',
        app_version: '2026.12.1',
      })?.app_version,
      '2026.12.1',
    );
    assert.ok(Object.keys(ANALYTICS_EVENT_CATALOG).length >= 48);
  });

  test('R440: classifyAiFailure maps errors to safe reason enums and numeric HTTP statuses without raw text', () => {
    assert.deepEqual(classifyAiFailure({ status: 404, message: 'Secret route /kvv-zelzate' }), {
      reason: 'endpoint_not_found',
      httpStatus: 404,
    });
    assert.deepEqual(classifyAiFailure({ status: 429 }), { reason: 'rate_limit', httpStatus: 429 });
    assert.deepEqual(classifyAiFailure({ status: 408 }), { reason: 'timeout', httpStatus: 408 });
    assert.deepEqual(classifyAiFailure({ status: 504 }), { reason: 'timeout', httpStatus: 504 });
    assert.deepEqual(classifyAiFailure({ status: 503 }), {
      reason: 'server_error',
      httpStatus: 503,
    });
    assert.deepEqual(classifyAiFailure({ status: 0, kind: 'network' }), {
      reason: 'network',
      httpStatus: 0,
    });
    assert.deepEqual(classifyAiFailure({ status: 200, kind: 'non-json', isHtml: true }), {
      reason: 'non_json',
      httpStatus: 200,
    });
    assert.deepEqual(classifyAiFailure({ status: 400 }), { reason: 'http_error', httpStatus: 400 });
    assert.deepEqual(classifyAiFailure('plain string error'), { reason: 'unknown', httpStatus: 0 });
  });

  test('R440: GPC, DNT, and opt-out suppress every new workflow event and leave pre-init queue empty', async () => {
    const emitAllNewWorkflowEvents = () => {
      captureEvent('sample_club_load_started');
      captureEvent('sample_club_loaded', { player_count: 25 });
      captureEvent('sample_club_load_failed');
      captureEvent('sample_club_exited', { reason: 'real_import' });
      captureEvent('analyst_request_aborted', { reasoning_mode: 'deep_high', stage: 'initial' });
      captureEvent('analyst_mode_downgraded', {
        from_mode: 'deep_high',
        to_mode: 'fast_lite',
        reason: 'server_error',
        http_status: 500,
        succeeded: true,
      });
      captureEvent('analyst_offline_fallback', {
        reasoning_mode: 'fast_lite',
        reason: 'endpoint_not_found',
        http_status: 404,
        after_fast_retry: false,
      });
      captureEvent('analyst_request_failed', {
        reasoning_mode: 'fast_lite',
        reason: 'http_error',
        http_status: 400,
        after_fast_retry: false,
      });
      captureEvent('ai_match_debrief_requested', { has_tactic_summary: true });
      captureEvent('ai_match_debrief_completed', {
        flaw_count: 1,
        recommendation_count: 2,
        citation_count: 3,
      });
      captureEvent('ai_match_debrief_incomplete');
      captureEvent('ai_match_debrief_failed', { reason: 'server_error', http_status: 500 });
      captureEvent('ai_journey_briefing_requested', { trigger: 'manual', force_refresh: true });
      captureEvent('ai_journey_briefing_completed', {
        trigger: 'manual',
        citation_count: 2,
        action_count: 2,
      });
      captureEvent('ai_journey_briefing_failed', {
        trigger: 'auto',
        reason: 'timeout',
        http_status: 504,
      });
      captureEvent('tactics_slot_updated', { has_player_change: true, has_role_change: true });
      captureEvent('tactics_slots_swapped');
      captureEvent('tactics_best_xi_previewed');
      captureEvent('tactics_best_xi_applied', { filled_slot_count: 11 });
      captureEvent('tactics_slots_reset', { cleared_slot_count: 2 });
      captureEvent('recruitment_case_created', { stage: 'Scouted', interest: 'Interested' });
      captureEvent('recruitment_case_updated', {
        updated_stage: true,
        updated_interest: false,
        updated_notes: false,
      });
      captureEvent('recruitment_case_deleted');
      captureEvent('recruitment_shortlist_created', { initial_player_count: 2 });
      captureEvent('recruitment_shortlist_deleted', { player_count: 2 });
      captureEvent('recruitment_target_toggled', { tracked: true, total_tracked_count: 4 });
      captureEvent('recruitment_targets_bulk_toggled', {
        tracked: true,
        changed_count: 2,
        total_tracked_count: 6,
      });
      captureEvent('compare_tray_player_added', { tray_count: 1 });
      captureEvent('compare_tray_player_removed', { tray_count: 0 });
      captureEvent('compare_tray_full_rejected', { tray_count: 4 });
      captureEvent('compare_tray_cleared', { cleared_count: 2 });
      captureEvent('report_exported', { report_kind: 'save_chronicle', format: 'html' });
    };

    const scenarios: Array<{ name: string; enableGate: () => void; disableGate: () => void }> = [
      {
        name: 'opt-out',
        enableGate: () => setUsageSignalsEnabled(false, storage),
        disableGate: () => setUsageSignalsEnabled(true, storage),
      },
      {
        name: 'DNT',
        enableGate: () => setNavigator({ doNotTrack: '1' }),
        disableGate: () => setNavigator({}),
      },
      {
        name: 'GPC',
        enableGate: () => setNavigator({ globalPrivacyControl: true }),
        disableGate: () => setNavigator({}),
      },
    ];

    for (const scenario of scenarios) {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
      storage = new FakeStorage();
      installStorage(storage);
      setNavigator({});

      scenario.enableGate();
      emitAllNewWorkflowEvents();

      // Re-enable privacy gate before initTelemetry to verify the pre-init queue stayed empty
      scenario.disableGate();
      const flushed: Array<{ event: string; properties?: Record<string, unknown> }> = [];
      await initTelemetry(
        { posthogKey: `phc_r440_${scenario.name}` },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              flushed.push({ event, properties });
            },
          }),
        },
      );
      assert.deepEqual(
        flushed,
        [],
        `${scenario.name} must drop every new workflow event and keep pre-init queue empty`,
      );
    }
  });

  test('R440: CommandHubApp wires Sample Club lifecycle transitions cleanly', () => {
    const appSource = readFileSync(new URL('../CommandHubApp.tsx', import.meta.url), 'utf8');
    assert.match(appSource, /captureEvent\('sample_club_load_started'\)/);
    assert.match(
      appSource,
      /captureEvent\('sample_club_loaded',\s*\{\s*player_count:\s*fixture\.players\.length\s*\}\)/,
    );
    assert.match(
      appSource,
      /reportWorkflowFailure\(\{[\s\S]*?scope:\s*'onboarding\.sample_club'[\s\S]*?name:\s*'sample_club_load_failed'/,
    );
    assert.match(
      appSource,
      /handleExitDemoForRealImport[\s\S]*?captureEvent\('sample_club_exited',\s*\{\s*reason:\s*'real_import'\s*\}\)/,
    );
    assert.match(
      appSource,
      /handleExitDemoMode[\s\S]*?captureEvent\('sample_club_exited',\s*\{\s*reason:\s*'manual'\s*\}\)/,
    );
  });

  test('R495: fm_save_import_failed and squad_view_import_failed allow-lists accept all classified reasons and reject invalid ones', () => {
    const fmReasons = [
      'not_fm_save',
      'unsupported_game',
      'corrupt_save',
      'out_of_memory',
      'memfs_limit',
      'worker_init_failed',
      'server_unauthorized',
      'server_timeout',
      'server_unreachable',
      'unknown_error',
      'offline_server_route',
      'cancelled_by_user',
    ] as const;

    for (const reason of fmReasons) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('fm_save_import_failed', {
          transport: 'phone',
          reason,
          file_name: 'secret.fm',
        }),
        { transport: 'phone', reason },
      );
    }
    assert.deepEqual(
      sanitizeAnalyticsProperties('fm_save_import_failed', {
        transport: 'server',
        reason: 'raw_stack_trace',
      }),
      { transport: 'server' },
    );

    for (const failureReason of [
      'missing_columns',
      'no_player_rows',
      'parse_error',
      'storage_quota',
    ] as const) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('squad_view_import_failed', {
          file_format: 'csv',
          failure_reason: failureReason,
        }),
        { file_format: 'csv', failure_reason: failureReason },
      );
    }
  });

  test('R495: trackSessionStarted records is_pwa_standalone and trackSquadViewImported increments save_sync_count', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r495_return_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const day1 = new Date('2026-12-18T10:00:00.000Z');
    assert.equal(
      trackSessionStarted({ hasExistingSave: true, isPwaStandalone: true, now: day1, storage }),
      true,
    );
    assert.equal(captured[0].event, 'session_started');
    assert.equal(captured[0].properties?.is_pwa_standalone, true);

    assert.equal(
      trackSquadViewImported({
        fileFormat: 'csv',
        playerCount: 18,
        attributeCoverageCount: 30,
        hasWages: true,
        fromDemo: true,
        destination: 'managed_squad',
        now: day1,
        storage,
      }),
      true,
    );
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-18|2026-12-18|1');
    assert.deepEqual(captured[1], {
      event: 'squad_view_imported',
      properties: {
        app_version: '1.0.0',
        file_format: 'csv',
        player_count: 18,
        attribute_coverage_count: 30,
        has_wages: true,
        is_repeat_sync: false,
        from_demo: true,
        destination: 'managed_squad',
      },
    });

    assert.equal(
      trackSquadViewImported({
        fileFormat: 'html',
        playerCount: 5,
        attributeCoverageCount: 12,
        hasWages: false,
        fromDemo: false,
        destination: 'recruitment_shortlist',
        now: day1,
        storage,
      }),
      true,
    );
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-18|2026-12-18|1');
    assert.equal(captured[2].properties?.is_repeat_sync, true);
    assert.equal(captured[2].properties?.destination, 'recruitment_shortlist');
  });

  test('R495: PWA install lifecycle events are allow-listed, strip PII, and honor opt-out', async () => {
    assert.equal(isAllowListedAnalyticsEvent('pwa_install_prompt_available'), true);
    assert.equal(isAllowListedAnalyticsEvent('pwa_install_prompt_outcome'), true);
    assert.equal(isAllowListedAnalyticsEvent('pwa_app_installed'), true);
    assert.equal(isAllowListedAnalyticsEvent('pwa_install_banner_dismissed'), true);

    assert.equal(
      sanitizeAnalyticsProperties('pwa_install_prompt_available', { user_agent: 'secret' }),
      undefined,
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('pwa_install_prompt_outcome', {
        outcome: 'accepted',
        platform: 'android',
      }),
      { outcome: 'accepted' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('pwa_install_prompt_outcome', { outcome: 'invalid' }),
      undefined,
    );

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r495_pwa_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('pwa_install_prompt_available');
    captureEvent('pwa_install_prompt_outcome', { outcome: 'dismissed' });
    captureEvent('pwa_app_installed');
    captureEvent('pwa_install_banner_dismissed');
    assert.deepEqual(
      captured.map((entry) => entry.event),
      [
        'pwa_install_prompt_available',
        'pwa_install_prompt_outcome',
        'pwa_app_installed',
        'pwa_install_banner_dismissed',
      ],
    );

    setUsageSignalsEnabled(false, storage);
    captureEvent('pwa_install_prompt_available');
    captureEvent('pwa_install_prompt_outcome', { outcome: 'accepted' });
    captureEvent('pwa_app_installed');
    captureEvent('pwa_install_banner_dismissed');
    assert.equal(captured.length, 4);
  });

  test('R496: defaults PostHog host to EU, normalizes git-SHA Sentry releases, and allow-lists backup failure reasons', async () => {
    assert.equal(DEFAULT_POSTHOG_HOST, 'https://eu.i.posthog.com');

    assert.equal(
      normalizeSentryRelease('8bc6674e34f13f315ccf20000a335b7b41002e1f'),
      '8bc6674e34f1',
    );
    assert.equal(normalizeSentryRelease('v1.2.3'), 'v1.2.3');
    assert.equal(
      normalizeSentryRelease('fm27-command-hub@1.0.0+build/extra-long-release-tag'),
      'fm27-command-hub-1.0.0-build-ext',
    );
    assert.equal(normalizeSentryRelease('   '), undefined);
    assert.equal(normalizeSentryRelease('!!!'), undefined);

    assert.equal(isAllowListedAnalyticsEvent('campaign_backup_export_failed'), true);
    assert.equal(isAllowListedAnalyticsEvent('campaign_backup_restore_failed'), true);
    assert.deepEqual(
      sanitizeAnalyticsProperties('campaign_backup_export_failed', {
        reason: 'download_failed',
        clubName: 'Secret FC',
      }),
      { reason: 'download_failed' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('campaign_backup_restore_failed', {
        reason: 'invalid_schema',
        fileName: 'secret.json',
      }),
      { reason: 'invalid_schema' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('campaign_backup_restore_failed', { reason: 'bogus_code' }),
      undefined,
    );

    let capturedRelease: string | undefined;
    await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        sentryRelease: '8bc6674e34f13f315ccf20000a335b7b41002e1f',
      },
      {
        loadSentry: async () => ({
          init: (options) => {
            capturedRelease = options.release;
          },
        }),
      },
    );
    assert.equal(capturedRelease, '8bc6674e34f1');
  });

  test('R565: reportWorkflowFailure routes caught and synthetic failures through Sentry + allow-listed events with redaction, opt-out, and share-link suppression', async () => {
    const sentryCalls: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        posthogKey: 'phc_r565_workflow',
      },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (exception, context) => {
            sentryCalls.push({ exception, context });
          },
        }),
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    // 1. Allow-listed failure events and properties
    assert.equal(isAllowListedAnalyticsEvent('report_export_failed'), true);
    assert.equal(isAllowListedAnalyticsEvent('share_link_failed'), true);
    assert.equal(isAllowListedAnalyticsEvent('storage_write_failed'), true);
    assert.equal(isAllowListedAnalyticsEvent('training_schedule_import_failed'), true);
    assert.deepEqual(
      sanitizeAnalyticsProperties('campaign_backup_export_failed', {
        reason: 'runtime_load_failed',
        clubName: 'Ajax',
      }),
      { reason: 'runtime_load_failed' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_view_import_failed', {
        file_format: 'csv',
        failure_reason: 'unexpected_error',
        fileName: 'secret-shortlist.csv',
      }),
      { file_format: 'csv', failure_reason: 'unexpected_error' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('report_export_failed', {
        report_kind: 'squad',
        format: 'html',
        stage: 'prepare',
        clubName: 'Arsenal FC',
      }),
      { report_kind: 'squad', format: 'html', stage: 'prepare' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('share_link_failed', {
        mode: 'tactics',
        reason: 'payload_too_large',
        playerName: 'Bukayo Saka',
      }),
      { mode: 'tactics', reason: 'payload_too_large' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('storage_write_failed', {
        store: 'save_chronicle',
        operation: 'reorder',
        chapterTitle: 'Title Race',
      }),
      { store: 'save_chronicle', operation: 'reorder' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('training_schedule_import_failed', {
        reason: 'parse_error',
        fileName: 'my_schedule.csv',
      }),
      { reason: 'parse_error' },
    );

    // 2. Caught error with PII is sanitized before Sentry + allow-listed analytics emitted
    reportWorkflowFailure({
      scope: 'recruitment.shortlist_import',
      stage: 'parse_file',
      error: new Error(
        'Failed to parse ajax_scouts.csv for club "Arsenal FC" player "Bukayo Saka" api_key=sk-1234567890abcdef1234',
      ),
      context: { fileType: 'csv', clubName: 'Arsenal FC' },
      event: {
        name: 'squad_view_import_failed',
        properties: { file_format: 'csv', failure_reason: 'parse_error' },
      },
    });
    assert.equal(sentryCalls.length, 1);
    const firstErr = sentryCalls[0].exception as Error;
    assert.doesNotMatch(firstErr.message, /ajax_scouts\.csv|Arsenal FC|Bukayo Saka|sk-123456/);
    assert.equal(sentryCalls[0].context?.tags?.scope, 'recruitment.shortlist_import');
    assert.equal(sentryCalls[0].context?.tags?.stage, 'parse_file');
    assert.equal(sentryCalls[0].context?.tags?.fileType, 'csv');
    assert.equal(sentryCalls[0].context?.tags?.clubName, undefined);
    assert.deepEqual(posthogCalls[0], {
      event: 'squad_view_import_failed',
      properties: { app_version: '1.0.0', file_format: 'csv', failure_reason: 'parse_error' },
    });

    // 3. Synthetic failure descriptor (no caught error) builds safe Error with scope/stage
    reportWorkflowFailure({
      scope: 'save_chronicle.storage',
      stage: 'save_chapter',
      message: 'Failed to save chronicle chapter in browser storage',
      event: {
        name: 'storage_write_failed',
        properties: { store: 'save_chronicle', operation: 'put' },
      },
    });
    assert.equal(sentryCalls.length, 2);
    assert.equal(
      (sentryCalls[1].exception as Error).message,
      'Failed to save chronicle chapter in browser storage',
    );
    assert.equal(sentryCalls[1].context?.tags?.scope, 'save_chronicle.storage');
    assert.equal(sentryCalls[1].context?.tags?.stage, 'save_chapter');
    assert.deepEqual(posthogCalls[1], {
      event: 'storage_write_failed',
      properties: { app_version: '1.0.0', store: 'save_chronicle', operation: 'put' },
    });

    // 4. Never throws even if custom sinks throw
    assert.doesNotThrow(() =>
      reportWorkflowFailure({
        scope: 'test.safe',
        stage: 'throw_sink',
        error: new Error('boom'),
        event: {
          name: 'storage_write_failed',
          properties: { store: 'save_history', operation: 'put' },
        },
        captureExceptionFn: () => {
          throw new Error('sentry sink failed');
        },
        captureEventFn: () => {
          throw new Error('posthog sink failed');
        },
      }),
    );

    // 5. Silent no-op when opted out
    setUsageSignalsEnabled(false, storage);
    reportWorkflowFailure({
      scope: 'report.export',
      stage: 'download',
      message: 'opted out failure',
      event: {
        name: 'report_export_failed',
        properties: { report_kind: 'squad', format: 'csv', stage: 'download' },
      },
    });
    assert.equal(sentryCalls.length, 2);
    assert.equal(posthogCalls.length, 2);

    // 6. Silent no-op in ?share= link session
    setUsageSignalsEnabled(true, storage);
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { search: '?share=v1.eyJ2IjoxfQ' },
    };
    try {
      reportWorkflowFailure({
        scope: 'report.share_link',
        stage: 'share_failed',
        message: 'share session failure',
        event: {
          name: 'share_link_failed',
          properties: { mode: 'club', reason: 'share_failed' },
        },
      });
      assert.equal(sentryCalls.length, 2);
      assert.equal(posthogCalls.length, 2);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  test('R566: Journey diff CTA, Hub panel, Save Journey, Chronicle, League Report, Staff, Training, Contract, and Analyst retry/source events are allow-listed and sanitized', async () => {
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r566_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    const r566Events: Array<{
      event: AnalyticsEventName;
      raw: Record<string, unknown>;
      expected: Record<string, unknown>;
    }> = [
      {
        event: 'hub_panel_viewed',
        raw: { panel: 'journey', clubName: 'Arsenal FC' },
        expected: { panel: 'journey' },
      },
      {
        event: 'journey_diff_cta_shown',
        raw: { source: 'toast', fromDate: '01/08/2027' },
        expected: { source: 'toast' },
      },
      {
        event: 'journey_diff_cta_clicked',
        raw: { source: 'mobile_home_tile', saveName: 'auto_save.fm' },
        expected: { source: 'mobile_home_tile' },
      },
      {
        event: 'journey_snapshot_pair_changed',
        raw: { selector: 'from', snapshot_count: 5, playerName: 'Bukayo Saka' },
        expected: { selector: 'from', snapshot_count: 5 },
      },
      {
        event: 'journey_timeline_metric_changed',
        raw: { metric: 'xgDiff', freeText: 'secret' },
        expected: { metric: 'xgDiff' },
      },
      {
        event: 'journey_diff_tab_changed',
        raw: { tab: 'risers', notes: 'private' },
        expected: { tab: 'risers' },
      },
      {
        event: 'journey_analyst_handoff',
        raw: { kind: 'journey_summary', prompt: 'Do not send prompt text' },
        expected: { kind: 'journey_summary' },
      },
      {
        event: 'journey_snapshot_deleted',
        raw: { remaining_count: 2, snapshotLabel: 'Jan 2028' },
        expected: { remaining_count: 2 },
      },
      {
        event: 'journey_snapshots_cleared',
        raw: { cleared_count: 4, club: 'KVV Zelzate' },
        expected: { cleared_count: 4 },
      },
      {
        event: 'chronicle_chapter_created',
        raw: { chapter_count: 3, title: 'Title Race' },
        expected: { chapter_count: 3 },
      },
      {
        event: 'chronicle_chapter_saved',
        raw: { has_notes: true, has_date_range: true, body: 'Private chapter text' },
        expected: { has_notes: true, has_date_range: true },
      },
      {
        event: 'chronicle_chapter_deleted',
        raw: { remaining_count: 2, title: 'Deleted' },
        expected: { remaining_count: 2 },
      },
      {
        event: 'chronicle_chapter_restored',
        raw: { chapter_count: 3 },
        expected: { chapter_count: 3 },
      },
      {
        event: 'chronicle_chapter_reordered',
        raw: { direction: 'up', chapter_count: 3 },
        expected: { direction: 'up', chapter_count: 3 },
      },
      {
        event: 'league_report_scope_changed',
        raw: { scope: 'firstTeam', division: 'Premier League' },
        expected: { scope: 'firstTeam' },
      },
      {
        event: 'league_report_table_sorted',
        raw: { sort_key: 'goalsFor', direction: 'desc', teamName: 'Arsenal' },
        expected: { sort_key: 'goalsFor', direction: 'desc' },
      },
      {
        event: 'league_report_analyst_handoff',
        raw: { kind: 'benchmark', promptText: 'Secret prompt' },
        expected: { kind: 'benchmark' },
      },
      {
        event: 'staff_view_changed',
        raw: { view: 'matrix', club: 'Ajax' },
        expected: { view: 'matrix' },
      },
      {
        event: 'staff_filter_changed',
        raw: { filter: 'coaching', searchQuery: 'John Doe' },
        expected: { filter: 'coaching' },
      },
      {
        event: 'staff_analyst_handoff',
        raw: { view: 'directory', staffName: 'Coach Name' },
        expected: { view: 'directory' },
      },
      {
        event: 'training_schedule_imported',
        raw: { day_count: 7, fileName: 'my_training.fmf' },
        expected: { day_count: 7 },
      },
      {
        event: 'contract_decision_saved',
        raw: { decision: 'renew', target_kind: 'player', playerName: 'Declan Rice' },
        expected: { decision: 'renew', target_kind: 'player' },
      },
      {
        event: 'contract_plan_cleared',
        raw: { cleared_count: 2 },
        expected: { cleared_count: 2 },
      },
      {
        event: 'analyst_prompt_submitted',
        raw: {
          reasoning_mode: 'deep_high',
          image_count: 0,
          fm_file_count: 1,
          is_fm_save_import: true,
          is_journey_comparison: false,
          is_retry: true,
          prompt_source: 'journey_handoff',
          message: 'Never send free text',
        },
        expected: {
          reasoning_mode: 'deep_high',
          image_count: 0,
          fm_file_count: 1,
          is_fm_save_import: true,
          is_journey_comparison: false,
          is_retry: true,
          prompt_source: 'journey_handoff',
        },
      },
    ];

    for (const item of r566Events) {
      assert.equal(isAllowListedAnalyticsEvent(item.event), true, `${item.event} allow-listed`);
      assert.ok(item.event in ANALYTICS_EVENT_CATALOG, `${item.event} in catalog`);
      assert.deepEqual(
        sanitizeAnalyticsProperties(item.event, item.raw),
        item.expected,
        `${item.event} strips unknown/PII keys`,
      );
      captureEvent(item.event, item.raw as never);
    }

    assert.equal(posthogCalls.length, r566Events.length);
    for (let i = 0; i < r566Events.length; i += 1) {
      assert.deepEqual(posthogCalls[i], {
        event: r566Events[i].event,
        properties: { ...r566Events[i].expected, app_version: '1.0.0' },
      });
    }

    // Opt-out drops all new events
    setUsageSignalsEnabled(false, storage);
    captureEvent('journey_diff_cta_shown', { source: 'toast' });
    captureEvent('hub_panel_viewed', { panel: 'journey' });
    captureEvent('chronicle_chapter_created', { chapter_count: 1 });
    assert.equal(posthogCalls.length, r566Events.length);

    // ?share= link session drops all new events
    setUsageSignalsEnabled(true, storage);
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { search: '?share=v1.eyJ2IjoxfQ' },
    };
    try {
      captureEvent('journey_diff_cta_clicked', { source: 'hub_tab' });
      captureEvent('league_report_scope_changed', { scope: 'firstTeam' });
      captureEvent('staff_view_changed', { view: 'chart' });
      assert.equal(posthogCalls.length, r566Events.length);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  test('R631: allow-lists partial_recovery_previewed, partial_recovery_resolved, and partial_recovery_retry while stripping PII and respecting opt-out / ?share=', async () => {
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r631_partial_recovery_catalog' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    assert.equal(isAllowListedAnalyticsEvent('partial_recovery_previewed'), true);
    assert.equal(isAllowListedAnalyticsEvent('partial_recovery_resolved'), true);
    assert.ok('partial_recovery_previewed' in ANALYTICS_EVENT_CATALOG);
    assert.ok('partial_recovery_resolved' in ANALYTICS_EVENT_CATALOG);

    // Strips unknown/PII keys and rejects invalid outcome enum values
    assert.equal(
      sanitizeAnalyticsProperties('partial_recovery_previewed', {
        clubName: 'KVV Zelzate',
        fileName: 'secret.fm',
      }),
      undefined,
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('partial_recovery_resolved', {
        outcome: 'confirmed',
        clubName: 'KVV Zelzate',
      }),
      { outcome: 'confirmed' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('partial_recovery_resolved', {
        outcome: 'invalid_outcome',
      }),
      undefined,
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('import_started', {
        entry_point: 'partial_recovery_retry',
        file_kind: 'fm_save',
        is_retry: true,
        fileName: 'secret.fm',
      }),
      {
        entry_point: 'partial_recovery_retry',
        file_kind: 'fm_save',
        is_retry: true,
      },
    );

    captureEvent('partial_recovery_previewed');
    captureEvent('partial_recovery_resolved', { outcome: 'confirmed' });
    captureEvent('partial_recovery_resolved', { outcome: 'restored' });
    captureEvent('partial_recovery_resolved', { outcome: 'retried' });
    captureEvent('import_started', {
      entry_point: 'partial_recovery_retry',
      file_kind: 'fm_save',
      is_retry: true,
    });

    assert.deepEqual(posthogCalls, [
      { event: 'partial_recovery_previewed', properties: { app_version: '1.0.0' } },
      {
        event: 'partial_recovery_resolved',
        properties: { app_version: '1.0.0', outcome: 'confirmed' },
      },
      {
        event: 'partial_recovery_resolved',
        properties: { app_version: '1.0.0', outcome: 'restored' },
      },
      {
        event: 'partial_recovery_resolved',
        properties: { app_version: '1.0.0', outcome: 'retried' },
      },
      {
        event: 'import_started',
        properties: {
          app_version: '1.0.0',
          entry_point: 'partial_recovery_retry',
          file_kind: 'fm_save',
          is_retry: true,
        },
      },
    ]);

    // Opt-out suppresses all partial recovery events and writes zero return-signal keys
    setUsageSignalsEnabled(false, storage);
    captureEvent('partial_recovery_previewed');
    captureEvent('partial_recovery_resolved', { outcome: 'confirmed' });
    assert.equal(posthogCalls.length, 5);
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);

    // ?share= suppresses all partial recovery events and deferred fm_save_imported
    setUsageSignalsEnabled(true, storage);
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { search: '?share=v1.eyJ2IjoxfQ' },
    };
    try {
      captureEvent('partial_recovery_previewed');
      captureEvent('partial_recovery_resolved', { outcome: 'restored' });
      const tracked = trackFmSaveImported({
        transport: 'phone',
        warningCount: 0,
        isCacheHit: false,
        fromDemo: false,
        storage,
      });
      assert.equal(tracked, false);
      assert.equal(posthogCalls.length, 5);
      assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  test('R632: shortlist imports leave save_sync_count unchanged before first .fm save, and analyst_response_received allows duration_ms and fallback_used', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r632_test_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const day1 = new Date('2026-12-20T10:00:00.000Z');
    // Dropping multiple scouting shortlist files must not increment save_sync_count
    assert.equal(
      trackSquadViewImported({
        fileFormat: 'html',
        playerCount: 12,
        attributeCoverageCount: 38,
        hasWages: true,
        fromDemo: true,
        destination: 'recruitment_shortlist',
        now: day1,
        storage,
      }),
      true,
    );
    assert.equal(
      trackSquadViewImported({
        fileFormat: 'csv',
        playerCount: 8,
        attributeCoverageCount: 25,
        hasWages: false,
        fromDemo: false,
        destination: 'recruitment_shortlist',
        now: day1,
        storage,
      }),
      true,
    );
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-20|2026-12-20|0');
    assert.equal(captured[0].event, 'squad_view_imported');
    assert.equal(captured[0].properties?.destination, 'recruitment_shortlist');
    assert.equal(captured[0].properties?.is_repeat_sync, false);
    assert.equal(captured[1].properties?.is_repeat_sync, false);

    // First real .fm save after shortlist imports still reports is_repeat_sync: false
    assert.equal(
      trackFmSaveImported({
        transport: 'phone',
        warningCount: 0,
        isCacheHit: false,
        fromDemo: false,
        now: day1,
        storage,
      }),
      true,
    );
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-20|2026-12-20|1');
    assert.equal(captured[2].event, 'fm_save_imported');
    assert.equal(captured[2].properties?.is_repeat_sync, false);

    // managed_squad still increments save_sync_count
    assert.equal(
      trackSquadViewImported({
        fileFormat: 'csv',
        playerCount: 22,
        attributeCoverageCount: 40,
        hasWages: true,
        fromDemo: false,
        destination: 'managed_squad',
        now: day1,
        storage,
      }),
      true,
    );
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-20|2026-12-20|2');

    // analyst_response_received allow-lists integer duration_ms and boolean fallback_used and strips raw text
    assert.deepEqual(
      sanitizeAnalyticsProperties('analyst_response_received', {
        reasoning_mode: 'fast_lite',
        player_updates_applied: 2,
        is_match_result: false,
        duration_ms: 3695,
        fallback_used: true,
        prompt_text: 'should be stripped',
      }),
      {
        reasoning_mode: 'fast_lite',
        player_updates_applied: 2,
        is_match_result: false,
        duration_ms: 3695,
        fallback_used: true,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('analyst_response_received', {
        reasoning_mode: 'deep_high',
        player_updates_applied: 0,
        is_match_result: false,
        duration_ms: 3695.4,
        fallback_used: 'yes',
      }),
      {
        reasoning_mode: 'deep_high',
        player_updates_applied: 0,
        is_match_result: false,
      },
    );
  });

  test('R633: full_sync_cta_clicked allow-lists strict source enum and strips arbitrary user fields', () => {
    assert.equal(isAllowListedAnalyticsEvent('full_sync_cta_clicked'), true);
    for (const source of ['finances_panel', 'mobile_club_home', 'baseline_strip'] as const) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('full_sync_cta_clicked', {
          source,
          club_name: 'KVV Zelzate',
          file_path: '/Users/demo/save.fm',
        }),
        { source },
      );
    }
    assert.equal(
      sanitizeAnalyticsProperties('full_sync_cta_clicked', {
        source: 'unknown_surface',
      }),
      undefined,
    );
  });

  test('R667: Sentry beforeSendTransaction scrubs transaction names, spans, URLs, query/fragment keys, request, breadcrumbs, user, suppresses ?share=, and fails closed on throwing getters', async () => {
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
    assert.ok(capturedOptions?.beforeSendTransaction);

    const txEvent = {
      transaction: 'https://hub.example.com/Users/alice/Kvv_Zelzate.fm?token=secret123#hash',
      user: { id: 'user-1', email: 'alice@example.com' },
      request: {
        url: 'https://hub.example.com/hub?share=abc123&token=secret123#frag',
        headers: { authorization: 'Bearer secret-token-12345' },
        cookies: { sid: 'cookie-val' },
        data: { players: ['Player A'] },
        query_string: 'share=abc123',
      },
      breadcrumbs: [
        {
          message: 'Loaded Kvv_Zelzate.fm for alice@example.com',
          data: {
            url: 'https://hub.example.com/api/fm27/usage?token=secret123#top',
            from: '/hub?tab=squad',
            to: '/squad?filter=gk#row1',
            authorization: 'Bearer secret-token-12345',
          },
        },
      ],
      spans: [
        null,
        'non-record-entry',
        {
          op: 'http.client',
          description:
            'GET https://hub.example.com/Users/alice/auto_save.fm?token=secret123#section',
          data: {
            'http.method': 'GET',
            'http.response.status_code': 200,
            'http.query': '?token=secret123',
            'http.fragment': '#section',
            'url.query': 'share=xyz',
            'url.fragment': 'frag',
            url: 'https://hub.example.com/api/fm27/usage?secret=12345#frag',
            'http.url': 'https://hub.example.com/Users/alice/save.fm?token=abcd',
            'url.full': 'https://hub.example.com/hub?share=xyz#top',
            from: '/hub?secret=12345',
            to: '/matches?token=abcd#tab',
            authorization: 'Bearer secret-token-12345',
            club: 'KVV Zelzate',
          },
        },
      ],
    };

    const scrubbed = capturedOptions.beforeSendTransaction(txEvent) as Record<string, unknown>;
    assert.ok(scrubbed);
    assert.equal(scrubbed.transaction, 'https://hub.example.com/<user>/<save-file>');
    assert.equal('user' in scrubbed, false);

    const request = scrubbed.request as Record<string, unknown>;
    assert.equal(request.url, 'https://hub.example.com/hub');
    assert.equal('headers' in request, false);
    assert.equal('cookies' in request, false);
    assert.equal('data' in request, false);
    assert.equal('query_string' in request, false);

    const breadcrumbs = scrubbed.breadcrumbs as Array<Record<string, unknown>>;
    assert.doesNotMatch(String(breadcrumbs[0].message), /Kvv_Zelzate\.fm|alice@example\.com/);
    const crumbData = breadcrumbs[0].data as Record<string, unknown>;
    assert.equal(crumbData.url, 'https://hub.example.com/api/fm27/usage');
    assert.equal(crumbData.from, '/hub');
    assert.equal(crumbData.to, '/squad');
    assert.equal(crumbData.authorization, '[redacted]');

    const spans = scrubbed.spans as Array<unknown>;
    const span = spans[2] as Record<string, unknown>;
    assert.equal(span.description, 'GET https://hub.example.com/<user>/<save-file>');
    const spanData = span.data as Record<string, unknown>;
    assert.equal(spanData['http.method'], 'GET');
    assert.equal(spanData['http.response.status_code'], 200);
    assert.equal('http.query' in spanData, false);
    assert.equal('http.fragment' in spanData, false);
    assert.equal('url.query' in spanData, false);
    assert.equal('url.fragment' in spanData, false);
    assert.equal(spanData.url, 'https://hub.example.com/api/fm27/usage');
    assert.equal(spanData['http.url'], 'https://hub.example.com/<user>/<save-file>');
    assert.equal(spanData['url.full'], 'https://hub.example.com/hub');
    assert.equal(spanData.from, '/hub');
    assert.equal(spanData.to, '/matches');
    assert.equal(spanData.authorization, '[redacted]');
    assert.equal(spanData.club, '[omitted]');

    // Non-array spans are ignored without throwing
    const nonArraySpansTx = { transaction: '/hub', spans: 'invalid' };
    assert.equal(capturedOptions.beforeSendTransaction(nonArraySpansTx), nonArraySpansTx);

    // Throwing getter fails closed with null
    const poisonedTx = {};
    Object.defineProperty(poisonedTx, 'transaction', {
      enumerable: true,
      get() {
        throw new Error('poisoned getter');
      },
    });
    assert.equal(capturedOptions.beforeSendTransaction(poisonedTx), null);

    // ?share= link suppresses transactions completely
    Object.defineProperty(globalThis, 'window', {
      value: { location: { search: '?share=encoded-snapshot' }, localStorage: storage },
      configurable: true,
      writable: true,
    });
    assert.equal(capturedOptions.beforeSendTransaction({ transaction: '/hub' }), null);
  });

  test('R701: Sentry beforeSendSpan scrubs client StreamedSpanJSON attributes, redacts on opt-out or ?share=, and fails safely on throwing getters', async () => {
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
    assert.ok(capturedOptions?.beforeSendSpan);

    const streamedSpan = {
      trace_id: '0123456789abcdef0123456789abcdef',
      span_id: '0123456789abcdef',
      name: 'GET /hub?share=CANARY_SHARE_TOKEN_12345&email=alice@example.com#top',
      start_timestamp: 1700000000,
      end_timestamp: 1700000001,
      status: 'ok',
      is_segment: true,
      attributes: {
        'sentry.op': 'pageload',
        'url.full': 'https://hub.example.com/hub?share=CANARY_SHARE_TOKEN_12345#top',
        'url.query': 'share=CANARY_SHARE_TOKEN_12345',
        'url.fragment': 'top',
        'user.ip_address': '203.0.113.10',
        'client.address': '198.51.100.5',
        'http.request.header.authorization': 'Bearer secret-token',
      },
    };
    const scrubbed = capturedOptions.beforeSendSpan(streamedSpan) as Record<string, unknown>;
    assert.equal(scrubbed.name, 'GET /hub');
    const attrs = scrubbed.attributes as Record<string, unknown>;
    assert.equal(attrs['sentry.op'], 'pageload');
    assert.equal(attrs['url.full'], 'https://hub.example.com/hub');
    assert.equal('url.query' in attrs, false);
    assert.equal('url.fragment' in attrs, false);
    assert.equal('user.ip_address' in attrs, false);
    assert.equal('client.address' in attrs, false);
    assert.equal('http.request.header.authorization' in attrs, false);

    // Runtime opt-out redacts span name and empties attributes without returning null
    setUsageSignalsEnabled(false);
    const optedOutSpan = capturedOptions.beforeSendSpan({
      name: 'GET /hub?share=secret',
      attributes: { 'url.full': 'https://hub.example.com/hub?share=secret' },
    }) as Record<string, unknown>;
    assert.equal(optedOutSpan.name, '[redacted]');
    assert.deepEqual(optedOutSpan.attributes, {});
    setUsageSignalsEnabled(true);

    // ?share= link redacts span name and empties attributes without returning null
    Object.defineProperty(globalThis, 'window', {
      value: { location: { search: '?share=encoded-snapshot' }, localStorage: storage },
      configurable: true,
      writable: true,
    });
    const shareSpan = capturedOptions.beforeSendSpan({
      name: 'GET /?share=encoded-snapshot',
      attributes: { 'url.full': 'https://hub.example.com/?share=encoded-snapshot' },
    }) as Record<string, unknown>;
    assert.equal(shareSpan.name, '[redacted]');
    assert.deepEqual(shareSpan.attributes, {});
  });

  test('R667: trackSessionStarted deduplicates across in-tab reloads via sessionStorage, falls back to memory when blocked, and clears tab storage on opt-out', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const tabEntries = new Map<string, string>();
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
      value: { localStorage: storage, sessionStorage: fakeTabStorage },
      configurable: true,
      writable: true,
    });

    await initTelemetry(
      { posthogKey: 'phc_r667_tab_key' },
      {
        loadPostHog: async () => ({
          init: () => {
            fakeTabStorage.setItem('ph_phc_r667_tab_key_posthog', '{"distinct_id":"anon-tab-1"}');
          },
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
          opt_out_capturing: () => {
            fakeTabStorage.setItem('__ph_opt_in_out_phc_r667_tab_key', '0');
          },
        }),
      },
    );

    const day1 = new Date('2026-12-21T10:00:00.000Z');
    assert.equal(trackSessionStarted({ hasExistingSave: false, now: day1, storage }), true);
    assert.equal(fakeTabStorage.getItem(SESSION_STARTED_STORAGE_KEY), '1');
    assert.equal(captured.length, 1);

    // Simulate in-tab reload or PWA update (in-memory guard resets, tab sessionStorage persists)
    resetReturnSignalsStateForTests({ preserveTabStorage: true });
    assert.equal(trackSessionStarted({ hasExistingSave: false, now: day1, storage }), false);
    assert.equal(captured.length, 1);

    // Simulate new tab (fresh sessionStorage) -> emits once again
    tabEntries.clear();
    resetReturnSignalsStateForTests({ preserveTabStorage: true });
    assert.equal(trackSessionStarted({ hasExistingSave: true, now: day1, storage }), true);
    assert.equal(captured.length, 2);

    // Opt-out clears both SESSION_STARTED_STORAGE_KEY and PostHog tab storage (including opt-out markers)
    fakeTabStorage.setItem('ph_phc_r667_tab_key_posthog', '{"distinct_id":"anon-tab-2"}');
    setUsageSignalsEnabled(false);
    assert.equal(fakeTabStorage.getItem(SESSION_STARTED_STORAGE_KEY), null);
    assert.equal(fakeTabStorage.getItem('ph_phc_r667_tab_key_posthog'), null);
    assert.equal(fakeTabStorage.getItem('__ph_opt_in_out_phc_r667_tab_key'), null);

    // Storage-blocked context falls back cleanly to in-memory deduplication without throwing
    setUsageSignalsEnabled(true);
    resetReturnSignalsStateForTests();
    const throwingTabStorage = {
      getItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
      removeItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
    };
    assert.equal(
      trackSessionStarted({
        hasExistingSave: true,
        now: day1,
        storage,
        tabStorage: throwingTabStorage,
      }),
      true,
    );
    assert.equal(
      trackSessionStarted({
        hasExistingSave: true,
        now: day1,
        storage,
        tabStorage: throwingTabStorage,
      }),
      false,
    );
    assert.equal(captured.length, 3);
  });

  test('R668: allow-lists new entry points, save_library events/store, and import_file_rejected while stripping PII and respecting opt-out', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r668_catalog_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    assert.equal(isAllowListedAnalyticsEvent('import_file_rejected'), true);
    assert.equal(isAllowListedAnalyticsEvent('save_library_opened'), true);
    assert.equal(isAllowListedAnalyticsEvent('save_library_switched'), true);
    assert.equal(isAllowListedAnalyticsEvent('save_library_switch_failed'), true);
    assert.equal(isAllowListedAnalyticsEvent('save_library_deleted'), true);

    assert.deepEqual(
      sanitizeAnalyticsProperties('import_started', {
        entry_point: 'save_library',
        file_kind: 'fm_save',
        is_retry: false,
        clubName: 'KVV Zelzate',
      }),
      { entry_point: 'save_library', file_kind: 'fm_save', is_retry: false },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('import_started', {
        entry_point: 'demo_banner',
        file_kind: 'fm_save',
        is_retry: false,
      }),
      { entry_point: 'demo_banner', file_kind: 'fm_save', is_retry: false },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('import_started', {
        entry_point: 'shortlist_view',
        file_kind: 'squad_view',
        is_retry: false,
      }),
      { entry_point: 'shortlist_view', file_kind: 'squad_view', is_retry: false },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('import_file_rejected', {
        file_kind: 'fmf_archive',
        entry_point: 'drag_drop',
        fileName: 'secret_tactic.fmf',
      }),
      { file_kind: 'fmf_archive', entry_point: 'drag_drop' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('import_file_rejected', {
        file_kind: 'pdf_file',
        entry_point: 'not_allowed',
      }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('storage_write_failed', {
        store: 'save_library',
        operation: 'delete',
        cacheKey: 'save-arsenal',
      }),
      { store: 'save_library', operation: 'delete' },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('save_library_opened', {
        entry_count: 3,
        clubName: 'Arsenal FC',
      }),
      { entry_count: 3 },
    );
    assert.equal(
      sanitizeAnalyticsProperties('save_library_switched', {
        clubName: 'Arsenal FC',
        saveFileName: 'arsenal.fm',
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('save_library_switch_failed', {
        cacheKey: 'save-arsenal',
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('save_library_deleted', {
        clubName: 'Arsenal FC',
      }),
      undefined,
    );

    captureEvent('save_library_opened', { entry_count: 2 });
    captureEvent('save_library_switched');
    captureEvent('save_library_switch_failed');
    captureEvent('save_library_deleted');
    captureEvent('import_file_rejected', { file_kind: 'backup_json', entry_point: 'file_ingest' });
    assert.equal(captured.length, 5);

    // Opt-out suppresses all new events
    setUsageSignalsEnabled(false);
    captureEvent('save_library_opened', { entry_count: 2 });
    captureEvent('save_library_switched');
    captureEvent('save_library_deleted');
    captureEvent('import_file_rejected', { file_kind: 'unsupported', entry_point: 'drag_drop' });
    assert.equal(captured.length, 5);
  });

  test('R672: allow-lists workspace_subtab_viewed and compact retention events while stripping PII and respecting opt-out', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r671_catalog_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const newEvents = [
      'workspace_subtab_viewed',
      'league_report_view_changed',
      'league_rival_drawer_opened',
      'mentoring_map_interacted',
      'mentoring_market_action',
      'journey_reopened_targets_shown',
      'shortlist_eligibility_filter_changed',
    ] as const;

    for (const eventName of newEvents) {
      assert.equal(
        isAllowListedAnalyticsEvent(eventName),
        true,
        `Expected ${eventName} to be allow-listed`,
      );
      assert.ok(ANALYTICS_EVENT_CATALOG[eventName], `Expected catalog schema for ${eventName}`);
    }

    // 1. workspace_subtab_viewed
    assert.deepEqual(
      sanitizeAnalyticsProperties('workspace_subtab_viewed', {
        workspace: 'squad',
        subtab: 'analytics',
        clubName: 'KVV Zelzate',
      }),
      { workspace: 'squad', subtab: 'analytics' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('workspace_subtab_viewed', {
        workspace: 'recruitment',
        subtab: 'raids',
      }),
      { workspace: 'recruitment', subtab: 'raids' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('workspace_subtab_viewed', {
        workspace: 'unknown_workspace',
        subtab: 'secret_tab',
      }),
      undefined,
    );

    // 2. league_report_view_changed & league_rival_drawer_opened
    assert.deepEqual(
      sanitizeAnalyticsProperties('league_report_view_changed', {
        view_mode: 'projections',
        clubName: 'Club Brugge',
      }),
      { view_mode: 'projections' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('league_report_view_changed', {
        view_mode: 'invalid_mode',
      }),
      undefined,
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('league_rival_drawer_opened', {
        is_next_opponent: true,
        rivalClubName: 'Anderlecht',
      }),
      { is_next_opponent: true },
    );
    assert.equal(
      sanitizeAnalyticsProperties('league_rival_drawer_opened', {
        is_next_opponent: 'yes',
      }),
      undefined,
    );

    // 3. mentoring_map_interacted & mentoring_market_action
    assert.deepEqual(
      sanitizeAnalyticsProperties('mentoring_map_interacted', {
        action: 'group_filter_changed',
        view_mode: 'list',
        group_scope: 'group',
        groupLabel: 'Unit A — Senior Midfielders',
        playerName: 'Jan Peeters',
      }),
      { action: 'group_filter_changed', view_mode: 'list', group_scope: 'group' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('mentoring_map_interacted', {
        action: 'click_player',
        view_mode: 'table',
        group_scope: 'Unit A',
      }),
      undefined,
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('mentoring_market_action', {
        action: 'track_toggled',
        tracked: true,
        candidateName: 'Lucas Vermeer',
      }),
      { action: 'track_toggled', tracked: true },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('mentoring_market_action', {
        action: 'analyst_handoff',
        prompt: 'Evaluate signing Lucas Vermeer',
      }),
      { action: 'analyst_handoff' },
    );

    // 4. journey_reopened_targets_shown
    assert.deepEqual(
      sanitizeAnalyticsProperties('journey_reopened_targets_shown', {
        reopened_count: 2,
        signed_count: 1,
        fromCacheKey: 'save-1',
        playerNames: 'Player A',
      }),
      { reopened_count: 2, signed_count: 1 },
    );
    assert.equal(
      sanitizeAnalyticsProperties('journey_reopened_targets_shown', {
        reopened_count: -1,
        signed_count: 1_000_001,
      }),
      undefined,
    );

    // 5. shortlist_eligibility_filter_changed
    assert.deepEqual(
      sanitizeAnalyticsProperties('shortlist_eligibility_filter_changed', {
        filter_kind: 'passport',
        passport_filter: 'EU_EEA',
        hide_foreign_u18: false,
        clubName: 'KVV Zelzate',
      }),
      { filter_kind: 'passport', passport_filter: 'EU_EEA', hide_foreign_u18: false },
    );
    assert.equal(
      sanitizeAnalyticsProperties('shortlist_eligibility_filter_changed', {
        filter_kind: 'age',
        passport_filter: 'BREXIT',
        hide_foreign_u18: 'true',
      }),
      undefined,
    );

    // Emit all 7 events and verify capture
    captureEvent('workspace_subtab_viewed', { workspace: 'tactics', subtab: 'prep' });
    captureEvent('league_report_view_changed', { view_mode: 'charts' });
    captureEvent('league_rival_drawer_opened', { is_next_opponent: false });
    captureEvent('mentoring_map_interacted', {
      action: 'view_mode_changed',
      view_mode: 'list',
      group_scope: 'all',
    });
    captureEvent('mentoring_market_action', { action: 'track_toggled', tracked: true });
    captureEvent('journey_reopened_targets_shown', { reopened_count: 3, signed_count: 0 });
    captureEvent('shortlist_eligibility_filter_changed', {
      filter_kind: 'foreign_u18',
      passport_filter: 'ALL',
      hide_foreign_u18: true,
    });
    assert.equal(captured.length, 7);

    // Opt-out suppresses all 7 new events
    setUsageSignalsEnabled(false);
    captureEvent('workspace_subtab_viewed', { workspace: 'training', subtab: 'individual' });
    captureEvent('league_report_view_changed', { view_mode: 'finances' });
    captureEvent('league_rival_drawer_opened', { is_next_opponent: true });
    captureEvent('mentoring_map_interacted', {
      action: 'group_filter_changed',
      view_mode: 'chart',
      group_scope: 'group',
    });
    captureEvent('mentoring_market_action', { action: 'analyst_handoff' });
    captureEvent('journey_reopened_targets_shown', { reopened_count: 1, signed_count: 1 });
    captureEvent('shortlist_eligibility_filter_changed', {
      filter_kind: 'passport',
      passport_filter: 'DOMESTIC',
      hide_foreign_u18: false,
    });
    assert.equal(captured.length, 7);
  });

  test('R713: allow-lists Matches sub-tabs, all 9 Full Sync CTA sources, and privacy-safe command_palette_item_selected', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r713_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    // 1. workspace_subtab_viewed supports matches workspace and matches/trends subtabs
    assert.deepEqual(
      sanitizeAnalyticsProperties('workspace_subtab_viewed', {
        workspace: 'matches',
        subtab: 'trends',
        clubName: 'KVV Zelzate',
      }),
      { workspace: 'matches', subtab: 'trends' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('workspace_subtab_viewed', {
        workspace: 'matches',
        subtab: 'matches',
      }),
      { workspace: 'matches', subtab: 'matches' },
    );

    // 2. full_sync_cta_clicked supports all sources and rejects unknown
    const allSources = [
      'finances_panel',
      'mobile_club_home',
      'baseline_strip',
      'match_prep',
      'market_scan',
      'staff_hire_targets',
      'career_job_market',
      'squad_stats_notice',
      'player_contract_tab',
      'club_governance',
      'league_report',
      'loan_watch',
      'match_log_archive',
      'season_recap',
      'play_vs_instructions',
    ] as const;
    for (const source of allSources) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('full_sync_cta_clicked', {
          source,
          playerName: 'Secret Player',
        }),
        { source },
      );
    }
    assert.equal(
      sanitizeAnalyticsProperties('full_sync_cta_clicked', { source: 'invalid_cta' }),
      undefined,
    );

    // 3. command_palette_item_selected allowlist & strict sanitization
    assert.equal(isAllowListedAnalyticsEvent('command_palette_item_selected'), true);
    assert.ok(ANALYTICS_EVENT_CATALOG.command_palette_item_selected);
    const categories = [
      'navigation',
      'formation_preset',
      'squad_player',
      'staff',
      'scout_target',
      'recent',
      'settings',
    ] as const;
    for (const [idx, category] of categories.entries()) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('command_palette_item_selected', {
          category,
          input_method: idx % 2 === 0 ? 'keyboard' : 'pointer',
          used_search: idx % 2 === 0,
          result_index: idx,
          query: 'Jan Peeters',
          title: 'Jan Peeters',
          subtitle: 'KVV Zelzate',
          id: 'player-123',
        }),
        {
          category,
          input_method: idx % 2 === 0 ? 'keyboard' : 'pointer',
          used_search: idx % 2 === 0,
          result_index: idx,
        },
      );
    }
    assert.equal(
      sanitizeAnalyticsProperties('command_palette_item_selected', {
        category: 'Squad Player',
        input_method: 'touch',
        used_search: 'yes',
        result_index: -1,
      }),
      undefined,
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('command_palette_item_selected', {
        category: 'navigation',
        input_method: 'keyboard',
        used_search: true,
        result_index: 1.5,
      }),
      {
        category: 'navigation',
        input_method: 'keyboard',
        used_search: true,
      },
    );

    // Emit and verify capture + opt-out gate
    captureEvent('workspace_subtab_viewed', { workspace: 'matches', subtab: 'trends' });
    captureEvent('full_sync_cta_clicked', { source: 'match_prep' });
    captureEvent('command_palette_item_selected', {
      category: 'squad_player',
      input_method: 'keyboard',
      used_search: true,
      result_index: 0,
    });
    assert.equal(captured.length, 3);

    setUsageSignalsEnabled(false);
    captureEvent('command_palette_item_selected', {
      category: 'navigation',
      input_method: 'pointer',
      used_search: false,
      result_index: 2,
    });
    assert.equal(captured.length, 3);
  });

  test('R739: PostHog init sets capture_performance: false, disable_external_dependency_loading: true, strict property_denylist, and before_send strips UA/device/session/GeoIP fields and injects $geoip_disable: true', async () => {
    let capturedOptions: PostHogInitOptions | undefined;

    await initTelemetry(
      { posthogKey: 'phc_r739_privacy_key' },
      {
        loadPostHog: async () => ({
          init: (_key, options) => {
            capturedOptions = options;
          },
        }),
      },
    );

    assert.ok(capturedOptions);
    assert.equal(capturedOptions.capture_performance, false);
    assert.equal(capturedOptions.disable_external_dependency_loading, true);
    assert.equal(capturedOptions.persistence, 'sessionStorage');
    assert.equal(capturedOptions.person_profiles, 'never');
    assert.ok(Array.isArray(capturedOptions.property_denylist));
    for (const deniedKey of [
      '$raw_user_agent',
      '$device_model',
      '$device_id',
      '$session_id',
      '$window_id',
      '$ip',
      '$timezone',
      '$timezone_offset',
      '$browser_language',
      '$browser_language_prefix',
      '$referrer',
      '$referring_domain',
      '$session_entry_referrer',
      '$session_entry_referring_domain',
      '$initial_referrer',
      '$initial_referring_domain',
      '$browser_version',
      '$os_version',
      '$screen_height',
      '$screen_width',
      '$viewport_height',
      '$viewport_width',
      '$device_type',
      '$geoip_city_name',
      '$geoip_country_code',
      '$geoip_postal_code',
    ]) {
      assert.ok(
        capturedOptions.property_denylist.includes(deniedKey),
        `Expected property_denylist to block ${deniedKey}`,
      );
    }

    assert.ok(capturedOptions.before_send);

    // Strips UA/device/session/window/IP and any $geoip_* keys while injecting $geoip_disable: true
    const rawPrivacyEvent: PostHogEventLike = {
      event: 'fm_save_imported',
      properties: {
        transport: 'phone',
        $raw_user_agent: 'SyntheticBrowser/1.0',
        $device_model: 'SyntheticPhone',
        $device_id: 'dev-123',
        $session_id: 'sess-456',
        $window_id: 'win-789',
        $ip: '203.0.113.1',
        $timezone: 'Europe/Brussels',
        $timezone_offset: -60,
        $browser_language: 'en-GB',
        $browser_language_prefix: 'en',
        $referrer: 'https://ref.example.com/thread?club=Zelzate',
        $referring_domain: 'ref.example.com',
        $session_entry_referrer: 'https://mail.example.com/inbox',
        $session_entry_referring_domain: 'mail.example.com',
        $initial_referrer: 'https://search.example.com/q?fm27',
        $initial_referring_domain: 'search.example.com',
        $geoip_city_name: 'ExampleCity',
        $geoip_country_code: 'XX',
        $geoip_custom_field: 'stripped',
        $current_url: 'https://hub.example.com/hub?tab=squad#top',
      },
    };
    const scrubbed = capturedOptions.before_send(rawPrivacyEvent);
    assert.ok(scrubbed?.properties);
    assert.equal(scrubbed.properties.transport, 'phone');
    assert.equal(scrubbed.properties.$geoip_disable, true);
    assert.equal(scrubbed.properties.$current_url, 'https://hub.example.com/hub');
    for (const stripped of [
      '$raw_user_agent',
      '$device_model',
      '$device_id',
      '$session_id',
      '$window_id',
      '$ip',
      '$timezone',
      '$timezone_offset',
      '$browser_language',
      '$browser_language_prefix',
      '$referrer',
      '$referring_domain',
      '$session_entry_referrer',
      '$session_entry_referring_domain',
      '$initial_referrer',
      '$initial_referring_domain',
      '$geoip_city_name',
      '$geoip_country_code',
      '$geoip_custom_field',
    ]) {
      assert.equal(
        Object.hasOwn(scrubbed.properties, stripped),
        false,
        `${stripped} must be stripped`,
      );
    }

    // Even an event with no properties receives $geoip_disable: true
    const minimal = capturedOptions.before_send({ event: 'all_data_cleared' });
    assert.deepEqual(minimal, {
      event: 'all_data_cleared',
      properties: { $geoip_disable: true },
    });
  });

  test('R739: toggling usage signals off disables active browser Sentry client and re-enables it in place without calling Sentry.init twice', async () => {
    let initCalls = 0;
    const clientOptions: { enabled?: boolean } = { enabled: true };
    const fakeClient = { getOptions: () => clientOptions };

    const result = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: () => {
            initCalls += 1;
            return fakeClient;
          },
          getClient: () => fakeClient,
          captureException: () => {},
        }),
      },
    );

    assert.deepEqual(result, { sentry: true, posthog: false });
    assert.equal(initCalls, 1);
    assert.equal(clientOptions.enabled, true);

    // Turning usage signals off immediately disables the active Sentry client
    setUsageSignalsEnabled(false, storage);
    assert.equal(clientOptions.enabled, false);

    // Turning usage signals back on re-enables the existing client without re-initializing
    setUsageSignalsEnabled(true, storage);
    assert.equal(clientOptions.enabled, true);
    assert.equal(initCalls, 1);
  });

  test('R739: every catalog event allows app_version, captureEvent injects default app_version (pre-init and live), and invalid explicit app_version is stripped', async () => {
    const allEvents = Object.keys(ANALYTICS_EVENT_CATALOG) as AnalyticsEventName[];
    assert.ok(allEvents.length >= 90);
    for (const eventName of allEvents) {
      assert.equal(
        ANALYTICS_EVENT_CATALOG[eventName].app_version,
        'v',
        `${eventName} must allow app_version under 'v' rule`,
      );
    }

    // Pre-init queued event receives default app_version
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    captureEvent('onboarding_viewed', {
      surface: 'hub_onboarding_card',
      viewport_class: 'desktop',
    });

    await initTelemetry(
      { posthogKey: 'phc_r739_version_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'onboarding_viewed');
    assert.equal(captured[0].properties?.app_version, '1.0.0');

    // Live capture preserves valid explicit app_version
    captureEvent('section_viewed', { section: 'squad', app_version: '2.4.1' });
    assert.equal(captured[1].properties?.app_version, '2.4.1');

    // Explicit invalid app_version fails SAFE_SENTRY_RELEASE_RE and is stripped rather than forwarded
    captureEvent('section_viewed', {
      section: 'tactics',
      app_version: '1.0.0; DROP TABLE users',
    });
    assert.equal(captured[2].properties?.section, 'tactics');
    assert.equal(captured[2].properties?.app_version, undefined);
  });

  test('R740: allow-lists all 24 new set-piece, tactical war room, role weight, and captaincy events plus club_governance & role_weight_profiles enums while stripping PII', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r740_catalog_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const validCalls: Array<[AnalyticsEventName, Record<string, unknown>]> = [
      [
        'set_piece_fmf_exported',
        {
          scope: 'routine',
          category: 'attacking_corners',
          routine_count: 1,
          fileName: 'secret.fmf',
        },
      ],
      [
        'set_piece_fmf_export_failed',
        { scope: 'pack', stage: 'serialize_pack', clubName: 'AFC Ajax' },
      ],
      [
        'set_piece_fmf_imported',
        {
          scope: 'pack',
          routine_count: 11,
          matched_slot_count: 18,
          total_slot_count: 20,
          entry_error_count: 0,
          fileName: 'pack.fmf',
        },
      ],
      ['set_piece_fmf_import_failed', { reason: 'zstd_corrupt', errorMessage: 'raw parser text' }],
      [
        'set_piece_variant_cloned',
        { category: 'attacking_corners', variant_count: 3, variantName: 'Secret Name' },
      ],
      ['set_piece_variant_deleted', { category: 'attacking_corners', variant_count: 2 }],
      ['set_piece_category_reset', { category: 'attacking_corners' }],
      [
        'set_piece_routine_edited',
        { category: 'attacking_corners', field_group: 'frequency', name: 'Leak' },
      ],
      ['set_piece_throw_in_style_changed', { third: 'attackingThird', style: 'long' }],
      ['set_piece_audit_routine_switched', { category: 'defending_corners', routineTitle: 'Leak' }],
      [
        'set_piece_audit_loaded',
        { category: 'attacking_corners', mode: 'added', from_pack: false },
      ],
      ['tactics_ball_sim_toggled', { enabled: true }],
      ['tactics_zone_grid_toggled', { enabled: false }],
      ['role_weight_editor_opened', { source: 'inspect_strip', has_custom_weights: true }],
      ['role_weight_profile_selected', { is_default: false, profile_count: 2 }],
      ['role_weight_profile_created', { profile_count: 2, profileName: 'My Meta' }],
      ['role_weight_profile_deleted', { remaining_count: 1 }],
      [
        'role_weight_profile_saved',
        {
          phase: 'in',
          modified_attribute_count: 6,
          auto_created_profile: false,
          roleName: 'Striker',
        },
      ],
      ['role_weight_profile_reset', { scope: 'role', phase: 'out' }],
      ['role_weight_profile_imported', { source: 'file', role_count: 3, fileName: 'weights.json' }],
      ['role_weight_profile_import_failed', { source: 'paste', reason: 'parse_error' }],
      ['role_weight_profile_exported', { is_default: false, role_count: 2 }],
      ['role_weight_profile_export_failed', {}],
      ['storage_write_failed', { store: 'role_weight_profiles', reason: 'quota_exceeded' }],
      ['full_sync_cta_clicked', { source: 'club_governance' }],
      [
        'captaincy_audit_analyst_handoff',
        { has_concerns: true, candidate_count: 4, captainName: 'Bram Maes' },
      ],
    ];

    for (const [event, props] of validCalls) {
      captureEvent(event, props);
    }

    assert.equal(captured.length, validCalls.length);
    const serialized = JSON.stringify(captured);
    assert.doesNotMatch(
      serialized,
      /secret\.fmf|AFC Ajax|pack\.fmf|raw parser text|Secret Name|Leak|My Meta|Striker|weights\.json|Bram Maes/,
    );

    // Invalid enum values are stripped rather than forwarded
    const beforeInvalid = captured.length;
    captureEvent('set_piece_fmf_import_failed', {
      reason: 'not_a_real_reason',
    } as never);
    captureEvent('role_weight_profile_saved', {
      phase: 'invalid_phase',
      modified_attribute_count: -3,
    } as never);
    captureEvent('role_weight_editor_opened', {
      source: 'unknown_source',
      has_custom_weights: 'yes',
    } as never);
    assert.equal(captured.length, beforeInvalid + 3);
    assert.equal(captured[beforeInvalid].properties?.reason, undefined);
    assert.equal(captured[beforeInvalid + 1].properties?.phase, undefined);
    assert.equal(captured[beforeInvalid + 1].properties?.modified_attribute_count, undefined);
    assert.equal(captured[beforeInvalid + 2].properties?.source, undefined);
    assert.equal(captured[beforeInvalid + 2].properties?.has_custom_weights, undefined);
  });

  test('R797: allow-lists transfer planner, sandbox, shortlist realism, future_contract, and loan drilldown events while stripping PII and respecting opt-out', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r797_catalog_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const validCalls: Array<[AnalyticsEventName, Record<string, unknown>]> = [
      ['storage_write_failed', { store: 'transfer_plan', operation: 'put', clubName: 'Secret FC' }],
      [
        'storage_write_failed',
        { store: 'transfer_plan', operation: 'clear', clubKey: 'club:secret' },
      ],
      [
        'window_transfer_plan_auto_built',
        {
          filled_slot_count: 2,
          total_slot_count: 3,
          budget_status: 'on_track',
          had_overrides: false,
          playerName: 'Leak Player',
        },
      ],
      [
        'window_transfer_plan_alternative_picked',
        { position_bucket: 'ST', budget_status: 'tight', playerId: '99999' },
      ],
      [
        'window_transfer_plan_exits_toggled',
        {
          enabled: true,
          suggested_exit_count: 2,
          included_exit_count: 1,
          action: 'include',
          scope: 'single',
          budget_status: 'over_budget',
          fee: 500_000,
        },
      ],
      [
        'window_transfer_plan_exported',
        {
          move_count: 4,
          filled_slot_count: 2,
          included_exit_count: 2,
          budget_status: 'on_track',
          is_demo_mode: false,
          clubName: 'FC Hidden',
        },
      ],
      [
        'transfer_plan_move_added',
        { kind: 'sign', position_group: 'FWD', total_move_count: 1, playerName: 'Secret Striker' },
      ],
      [
        'transfer_plan_move_removed',
        { kind: 'sell', remaining_move_count: 0, note: 'Private note' },
      ],
      ['transfer_plan_cleared', { cleared_count: 3, clubKey: 'club:hidden' }],
      [
        'shortlist_eligibility_filter_changed',
        {
          filter_kind: 'future_contract',
          passport_filter: 'DOMESTIC',
          hide_foreign_u18: false,
          hide_future_contract: true,
          clubName: 'Hidden Nation',
        },
      ],
      [
        'shortlist_realism_filter_changed',
        {
          filter_kind: 'signing',
          filter_value: 'LIKELY_OR_POSSIBLE',
          surface: 'drawer',
          playerName: 'Leak Target',
        },
      ],
      [
        'shortlist_realism_filter_changed',
        { filter_kind: 'loan', filter_value: 'REALISTIC', surface: 'toolbar' },
      ],
      [
        'loan_strategy_drilldown_clicked',
        { source: 'header_cta', has_position_filter: false, bucketCode: 'ST' },
      ],
      [
        'loan_strategy_drilldown_clicked',
        { source: 'position_card', has_position_filter: true, clubName: 'Leak Club' },
      ],
    ];

    for (const [event, props] of validCalls) {
      captureEvent(event, props as never);
    }

    assert.equal(captured.length, validCalls.length);
    const serialized = JSON.stringify(captured);
    assert.doesNotMatch(
      serialized,
      /Secret FC|club:secret|Leak Player|99999|FC Hidden|Secret Striker|Private note|club:hidden|Hidden Nation|Leak Target|Leak Club/,
    );
    assert.equal(captured[0].properties?.store, 'transfer_plan');
    assert.equal(captured[0].properties?.operation, 'put');
    assert.equal(captured[9].properties?.filter_kind, 'future_contract');
    assert.equal(captured[9].properties?.hide_future_contract, true);
    assert.equal(captured[12].properties?.bucketCode, undefined);

    // Invalid enum values and negative integers are stripped
    const badSanitized = sanitizeAnalyticsProperties('window_transfer_plan_auto_built', {
      filled_slot_count: -1,
      total_slot_count: 2.5,
      budget_status: 'unknown_status',
      had_overrides: 'yes',
    });
    assert.equal(badSanitized, undefined);

    const badRealism = sanitizeAnalyticsProperties('shortlist_realism_filter_changed', {
      filter_kind: 'other',
      filter_value: 'MAYBE',
      surface: 'modal',
    });
    assert.equal(badRealism, undefined);

    // Opt-out suppresses all R797 events
    const countBeforeOptOut = captured.length;
    setUsageSignalsEnabled(false);
    captureEvent('window_transfer_plan_auto_built', {
      filled_slot_count: 1,
      total_slot_count: 1,
      budget_status: 'on_track',
      had_overrides: false,
    });
    captureEvent('shortlist_realism_filter_changed', {
      filter_kind: 'loan',
      filter_value: 'REALISTIC',
      surface: 'toolbar',
    });
    captureEvent('loan_strategy_drilldown_clicked', {
      source: 'header_cta',
      has_position_filter: false,
    });
    assert.equal(captured.length, countBeforeOptOut);
  });

  test('R798: Youth Intake Radar, Squad Progression, and Season Recap events validate enums/counts, strip PII, and respect opt-out', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_test_r798' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => captured.push({ event, properties }),
        }),
      },
    );

    const validCalls: Array<[AnalyticsEventName, Record<string, unknown>]> = [
      [
        'youth_intake_radar_scope_changed',
        {
          scope: 'WORLDWIDE_U18',
          trigger: 'wave_alert_cta',
          worldwide_available: true,
          prospect_count: 14,
          clubName: 'Secret FC',
          playerName: 'Mateus Silva',
        },
      ],
      [
        'youth_intake_radar_scope_changed',
        {
          scope: 'MANAGED_CLUB',
          trigger: 'legacy_fallback_back',
          worldwide_available: false,
          prospect_count: 2,
          saveDate: '18 Mar 2028',
        },
      ],
      [
        'youth_intake_radar_filtered',
        {
          scope: 'WORLDWIDE_U18',
          position: 'GK',
          result_count: 3,
          nationality: 'Brazil',
        },
      ],
      [
        'squad_progression_controls_changed',
        {
          control: 'baseline',
          snapshot_count: 4,
          saveDate: '01 Feb 2028',
        },
      ],
      [
        'squad_progression_controls_changed',
        {
          control: 'direction',
          direction: 'RISERS',
          snapshot_count: 4,
          playerName: 'Leak Player',
        },
      ],
      [
        'squad_progression_controls_changed',
        {
          control: 'departed',
          enabled: true,
          snapshot_count: 4,
        },
      ],
      [
        'squad_progression_controls_changed',
        {
          control: 'minor_shifts',
          enabled: false,
          snapshot_count: 4,
        },
      ],
      [
        'squad_progression_snapshots_cleared',
        {
          cleared_count: 3,
          clubKey: 'club:secret',
        },
      ],
      [
        'season_recap_tab_changed',
        {
          tab: 'best_xi',
          source: 'side_card',
          clubName: 'AFC Richmond',
        },
      ],
      [
        'best_xi_lab_interacted',
        {
          action: 'formation_selected',
          view_mode: 'pitch',
          is_optimal: true,
          is_active_tactic: false,
          formation: '4-3-3 DM Wide',
        },
      ],
      [
        'season_recap_grades_filtered',
        {
          control: 'grade',
          grade_filter: 'D-F',
          position_filter: 'MID',
          sort_key: 'ga',
          playerName: 'Jamie Tartt',
        },
      ],
    ];

    for (const [event, props] of validCalls) {
      captureEvent(event, props as never);
    }

    assert.equal(captured.length, validCalls.length);
    const serialized = JSON.stringify(captured);
    assert.doesNotMatch(
      serialized,
      /Secret FC|Mateus Silva|18 Mar 2028|Brazil|01 Feb 2028|Leak Player|club:secret|AFC Richmond|4-3-3 DM Wide|Jamie Tartt/,
    );
    assert.equal(captured[0].properties?.scope, 'WORLDWIDE_U18');
    assert.equal(captured[0].properties?.trigger, 'wave_alert_cta');
    assert.equal(captured[0].properties?.worldwide_available, true);
    assert.equal(captured[0].properties?.prospect_count, 14);
    assert.equal(captured[9].properties?.formation, undefined);
    assert.equal(captured[10].properties?.grade_filter, 'D-F');

    // Invalid enum values and out-of-range integers are stripped
    assert.equal(
      sanitizeAnalyticsProperties('youth_intake_radar_scope_changed', {
        scope: 'EVERYWHERE',
        trigger: 'click',
        worldwide_available: 'yes',
        prospect_count: -1,
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('squad_progression_controls_changed', {
        control: 'invalid',
        direction: 'SIDEWAYS',
        enabled: 1,
        snapshot_count: 1.5,
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('season_recap_grades_filtered', {
        control: 'unknown',
        grade_filter: 'Z',
        position_filter: 'WB',
        sort_key: 'goals',
      }),
      undefined,
    );

    // Opt-out suppresses all R798 events
    const countBeforeOptOut = captured.length;
    setUsageSignalsEnabled(false);
    captureEvent('youth_intake_radar_scope_changed', {
      scope: 'WORLDWIDE_U18',
      trigger: 'scope_toggle',
      worldwide_available: true,
      prospect_count: 5,
    });
    captureEvent('squad_progression_controls_changed', {
      control: 'minor_shifts',
      enabled: true,
      snapshot_count: 2,
    });
    captureEvent('season_recap_tab_changed', {
      tab: 'squad_grades',
      source: 'tablist',
    });
    assert.equal(captured.length, countBeforeOptOut);
  });

  test('R835: browser Sentry beforeSend strips server_name, request.env, and metadata contexts, redacts sensitive tags and custom contexts, and fails closed', async () => {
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
    const scrubbed = capturedOptions.beforeSend({
      message: 'Client crash',
      server_name: 'edge-host-01',
      tags: {
        requestId: 'req-client-1',
        route: '/squad',
        status: 500,
        club_name: 'KVV Zelzate',
        player_name: 'John Smith',
        api_token: 'secret-token-value',
        prompt: 'private prompt',
      },
      contexts: {
        device: { model: 'Pixel 9' },
        os: { name: 'Android', version: '15' },
        browser: { name: 'Chrome', version: '132' },
        culture: { timezone: 'Europe/London' },
        gpu: { name: 'Adreno' },
        client_os: { name: 'Android' },
        trace: {
          trace_id: 'trace-r835',
          span_id: 'span-r835',
          data: { 'http.route': '/squad', 'url.query': 'share=secret' },
        },
        custom_save: { club_name: 'KVV Zelzate', stage: 'hydrate' },
      },
      request: {
        url: 'https://hub.example.com/squad?token=secret',
        method: 'GET',
        env: { REMOTE_ADDR: '198.51.100.5' },
      },
    }) as Record<string, unknown> | null;

    assert.ok(scrubbed);
    assert.equal('server_name' in scrubbed, false);
    assert.equal('env' in (scrubbed.request as Record<string, unknown>), false);
    const tags = scrubbed.tags as Record<string, unknown>;
    assert.equal(tags.requestId, 'req-client-1');
    assert.equal(tags.route, '/squad');
    assert.equal(tags.status, 500);
    assert.equal(tags.club_name, '[omitted]');
    assert.equal(tags.player_name, '[omitted]');
    assert.equal(tags.api_token, '[redacted]');
    assert.equal(tags.prompt, '[omitted]');

    const contexts = scrubbed.contexts as Record<string, unknown>;
    for (const key of ['device', 'os', 'browser', 'culture', 'gpu', 'client_os']) {
      assert.equal(key in contexts, false);
    }
    assert.equal((contexts.trace as Record<string, unknown>).trace_id, 'trace-r835');
    assert.equal((contexts.custom_save as Record<string, unknown>).club_name, '[omitted]');
    assert.equal((contexts.custom_save as Record<string, unknown>).stage, 'hydrate');

    const poisoned: Record<string, unknown> = { message: 'boom' };
    Object.defineProperty(poisoned, 'contexts', {
      enumerable: true,
      get() {
        throw new Error('poisoned contexts');
      },
    });
    assert.equal(capturedOptions.beforeSend(poisoned), null);
  });

  test('R835: ?share= sessions block preference opt-in sync, mid-load init, and queued event/exception draining', async () => {
    const mockLocation = { pathname: '/', search: '?share=r835_share_token' };
    Object.defineProperty(globalThis, 'window', {
      value: { location: mockLocation, localStorage: storage },
      configurable: true,
      writable: true,
    });

    let sentryLoads = 0;
    let posthogLoads = 0;
    let sentryOptInCalls = 0;
    let posthogOptInCalls = 0;
    let posthogOptOutCalls = 0;
    const sentryState = { enabled: true };
    const capturedEvents: string[] = [];
    const capturedExceptions: unknown[] = [];

    const loaders = {
      loadSentry: async () => {
        sentryLoads += 1;
        return {
          init: () => {},
          getClient: () => ({ getOptions: () => sentryState }),
          captureException: (err: unknown) => {
            capturedExceptions.push(err);
          },
        };
      },
      loadPostHog: async () => {
        posthogLoads += 1;
        return {
          init: () => {},
          capture: (event: string) => {
            capturedEvents.push(event);
          },
          opt_in_capturing: () => {
            posthogOptInCalls += 1;
          },
          opt_out_capturing: () => {
            posthogOptOutCalls += 1;
          },
        };
      },
    };
    const config = {
      sentryDsn: 'https://public@o123.ingest.sentry.io/456',
      posthogKey: 'phc_r835_key',
    };

    // 1. initTelemetry during ?share= defers without loading SDKs; toggling preference ON during ?share= still does NOT load SDKs
    assert.deepEqual(await initTelemetry(config, loaders), { sentry: false, posthog: false });
    assert.equal(sentryLoads, 0);
    assert.equal(posthogLoads, 0);

    setUsageSignalsEnabled(false);
    setUsageSignalsEnabled(true);
    await Promise.resolve();
    assert.equal(sentryLoads, 0);
    assert.equal(posthogLoads, 0);

    // 2. If ?share= activates mid-load while SDKs are resolving, init aborts before calling sdk.init
    mockLocation.search = '';
    let resolveSentry!: () => void;
    let resolvePostHog!: () => void;
    const midLoadPromise = initTelemetry(config, {
      loadSentry: async () => {
        await new Promise<void>((resolve) => {
          resolveSentry = resolve;
        });
        sentryOptInCalls += 1;
        return {
          init: () => {
            throw new Error('should not init Sentry during ?share=');
          },
        };
      },
      loadPostHog: async () => {
        await new Promise<void>((resolve) => {
          resolvePostHog = resolve;
        });
        return {
          init: () => {
            throw new Error('should not init PostHog during ?share=');
          },
        };
      },
    });
    mockLocation.search = '?share=activated_mid_load';
    resolveSentry();
    resolvePostHog();
    assert.deepEqual(await midLoadPromise, { sentry: false, posthog: false });
    assert.equal(sentryOptInCalls, 1);

    // 3. Leaving ?share= lets normal init succeed; re-entering ?share= and toggling preference ON disables Sentry & opts out PostHog
    mockLocation.search = '';
    assert.deepEqual(await initTelemetry(config, loaders), { sentry: true, posthog: true });
    assert.equal(sentryLoads, 1);
    assert.equal(posthogLoads, 1);

    mockLocation.search = '?share=reentered_after_init';
    setUsageSignalsEnabled(true);
    assert.equal(sentryState.enabled, false);
    assert.equal(posthogOptInCalls, 0);
    assert.equal(posthogOptOutCalls, 1);
    assert.deepEqual(capturedEvents, []);
    assert.deepEqual(capturedExceptions, []);
  });

  test('R836: Sentry automatically attaches active workspace tab when omitted and preserves explicit caller tab overrides', async () => {
    const captured: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];
    await initTelemetry(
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

    // 1. Before any section is tracked, tags.tab is omitted
    captureException(new Error('boot failure'), { scope: 'global.error' });
    assert.equal(captured.length, 1);
    assert.equal(captured[0].context?.tags?.scope, 'global.error');
    assert.equal(captured[0].context?.tags?.tab, undefined);

    // 2. When a section is active (including mobile_home), tags.tab is attached automatically
    trackSectionView('mobile_home');
    captureException(new Error('boundary crash'), {
      scope: 'error_boundary',
      component: 'AppErrorBoundary',
    });
    assert.equal(captured.length, 2);
    assert.equal(captured[1].context?.tags?.scope, 'error_boundary');
    assert.equal(captured[1].context?.tags?.tab, 'mobile_home');

    // 3. Explicit caller-provided tab takes precedence over getCurrentUsageSection()
    trackSectionView('squad');
    captureException(new Error('override crash'), { scope: 'tactics.save', tab: 'tactics' });
    assert.equal(captured.length, 3);
    assert.equal(captured[2].context?.tags?.scope, 'tactics.save');
    assert.equal(captured[2].context?.tags?.tab, 'tactics');

    // 4. Omitting context altogether still attaches tags.tab when a section is active
    captureException(new Error('bare crash'));
    assert.equal(captured.length, 4);
    assert.equal(captured[3].context?.tags?.tab, 'squad');
  });

  test('R836: allow-lists save_library_load_failed and save_library_switch_failed stage values while stripping PII', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r836_save_library_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    assert.equal(isAllowListedAnalyticsEvent('save_library_load_failed'), true);
    assert.equal(
      sanitizeAnalyticsProperties('save_library_load_failed', {
        clubName: 'Secret FC',
        cacheKey: 'save-secret',
      }),
      undefined,
    );

    for (const stage of [
      'missing_cached_payload',
      'hydrate_cached_save',
      'load_runtime',
    ] as const) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('save_library_switch_failed', {
          stage,
          clubName: 'Secret FC',
          cacheKey: 'save-secret',
        }),
        { stage },
      );
      captureEvent('save_library_switch_failed', { stage });
    }
    assert.equal(
      sanitizeAnalyticsProperties('save_library_switch_failed', {
        stage: 'invalid_stage',
        clubName: 'Secret FC',
      }),
      undefined,
    );

    captureEvent('save_library_load_failed');
    assert.deepEqual(
      captured.map((entry) => ({ event: entry.event, stage: entry.properties?.stage })),
      [
        { event: 'save_library_switch_failed', stage: 'missing_cached_payload' },
        { event: 'save_library_switch_failed', stage: 'hydrate_cached_save' },
        { event: 'save_library_switch_failed', stage: 'load_runtime' },
        { event: 'save_library_load_failed', stage: undefined },
      ],
    );
  });

  test('R837: allow-lists Window Transfer Planner exit scope/action/count, Opponent Conquest Dex, and Manager Action Radar events while rejecting invalid enums and stripping PII', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r837_catalog_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    // 1. Window Transfer Planner exit toggle extension
    assert.deepEqual(
      sanitizeAnalyticsProperties('window_transfer_plan_exits_toggled', {
        enabled: true,
        suggested_exit_count: 3,
        included_exit_count: 2,
        action: 'exclude',
        scope: 'single',
        budget_status: 'tight',
        playerName: 'Secret Striker',
        playerId: 'p-123',
        fee: 15_000_000,
      }),
      {
        enabled: true,
        suggested_exit_count: 3,
        included_exit_count: 2,
        action: 'exclude',
        scope: 'single',
        budget_status: 'tight',
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('window_transfer_plan_exits_toggled', {
        enabled: false,
        suggested_exit_count: 3,
        included_exit_count: -1,
        action: 'toggle',
        scope: 'partial',
        budget_status: 'on_track',
      }),
      {
        enabled: false,
        suggested_exit_count: 3,
        budget_status: 'on_track',
      },
    );

    // 2. Opponent Conquest Dex events
    assert.equal(isAllowListedAnalyticsEvent('conquest_dex_controls_changed'), true);
    assert.equal(isAllowListedAnalyticsEvent('conquest_dex_opponent_filter_changed'), true);
    assert.deepEqual(
      sanitizeAnalyticsProperties('conquest_dex_controls_changed', {
        control: 'sort',
        status_filter: 'away_conquered',
        sort_key: 'goalDiff',
        direction: 'desc',
        expanded: true,
        visible_count: 12,
        opponent: 'Club NXT',
        clubName: 'KVV Zelzate',
      }),
      {
        control: 'sort',
        status_filter: 'away_conquered',
        sort_key: 'goalDiff',
        direction: 'desc',
        expanded: true,
        visible_count: 12,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('conquest_dex_opponent_filter_changed', {
        action: 'apply',
        source: 'nemesis_spotlight',
        is_nemesis: true,
        opponent_status: 'unbeaten',
        visible_count: 2,
        opponentName: 'Club NXT',
        normalizedKey: 'club nxt',
        matchDate: '2026-10-12',
      }),
      {
        action: 'apply',
        source: 'nemesis_spotlight',
        is_nemesis: true,
        opponent_status: 'unbeaten',
        visible_count: 2,
      },
    );
    assert.equal(
      sanitizeAnalyticsProperties('conquest_dex_opponent_filter_changed', {
        action: 'invalid_action',
        source: 'invalid_source',
        opponent_status: 'drawn',
        opponentName: 'Club NXT',
      }),
      undefined,
    );

    // 3. Manager Action Radar events & Analyst prompt_source: 'action_radar'
    assert.deepEqual(
      sanitizeAnalyticsProperties('analyst_prompt_submitted', {
        reasoning_mode: 'deep_high',
        image_count: 0,
        fm_file_count: 0,
        is_fm_save_import: false,
        is_journey_comparison: false,
        prompt_source: 'action_radar',
        prompt: 'Secret prompt text',
      }),
      {
        reasoning_mode: 'deep_high',
        image_count: 0,
        fm_file_count: 0,
        is_fm_save_import: false,
        is_journey_comparison: false,
        prompt_source: 'action_radar',
      },
    );

    const radarValidCalls: Array<[AnalyticsEventName, Record<string, unknown>]> = [
      [
        'action_radar_alert_clicked',
        {
          surface: 'desktop_hub',
          tier: 'act_now',
          domain: 'promises',
          target_tab: 'sync',
          clubName: 'Brighton',
          title: 'Club Promise Urgent',
        },
      ],
      [
        'action_radar_analyst_handoff',
        {
          surface: 'desktop_hub',
          tier: 'soon',
          domain: 'contracts',
          playerName: 'Star Winger',
        },
      ],
      [
        'action_radar_alert_dismissed',
        {
          surface: 'mobile_home',
          tier: 'fyi',
          domain: 'finances',
          remaining_count: 4,
          saveDate: '2027-01-15',
        },
      ],
      [
        'action_radar_dismissed_restored',
        { surface: 'mobile_home', restored_count: 2, clubKey: 'club:brighton' },
      ],
      [
        'action_radar_filtered',
        { tier_filter: 'act_now', result_count: 3, detail: 'Secret alert text' },
      ],
      [
        'action_radar_panel_toggled',
        { surface: 'desktop_hub', control: 'card_collapse', expanded: true, clubName: 'Brighton' },
      ],
    ];

    for (const [eventName, payload] of radarValidCalls) {
      assert.equal(isAllowListedAnalyticsEvent(eventName), true);
      captureEvent(eventName, payload as never);
    }

    assert.equal(captured.length, radarValidCalls.length);
    for (const entry of captured) {
      const props = entry.properties ?? {};
      assert.equal(props.clubName, undefined);
      assert.equal(props.playerName, undefined);
      assert.equal(props.saveDate, undefined);
      assert.equal(props.title, undefined);
      assert.equal(props.detail, undefined);
      assert.equal(props.clubKey, undefined);
    }

    assert.equal(
      sanitizeAnalyticsProperties('action_radar_alert_clicked', {
        surface: 'tablet',
        tier: 'critical',
        domain: 'unknown_domain',
        target_tab: 'invalid_tab',
      }),
      undefined,
    );
  });

  test('R847: createClientSentryAdapter disables DOM breadcrumbs and default global handlers while preserving browser tracing, captureException, and getClient', () => {
    const breadcrumbCalls: Array<{ dom?: boolean } | undefined> = [];
    let tracingCalls = 0;
    const globalHandlerCalls: Array<
      { onerror?: boolean; onunhandledrejection?: boolean } | undefined
    > = [];
    const initCalls: Array<SentryInitOptions & { integrations?: string[] }> = [];
    const capturedExceptions: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];
    const fakeClient = { getOptions: () => ({ enabled: true }) };

    const adapter = createClientSentryAdapter<string>({
      init: (options) => {
        initCalls.push(options);
        return fakeClient;
      },
      breadcrumbsIntegration: (options) => {
        breadcrumbCalls.push(options);
        return 'breadcrumbs:no-dom';
      },
      browserTracingIntegration: () => {
        tracingCalls += 1;
        return 'browser-tracing';
      },
      globalHandlersIntegration: (options) => {
        globalHandlerCalls.push(options);
        return 'global-handlers:disabled';
      },
      captureException: (exception, context) => {
        capturedExceptions.push({ exception, context });
        return 'evt-1';
      },
      getClient: () => fakeClient,
    });

    const initResult = adapter.init({
      dsn: 'https://public@o123.ingest.sentry.io/456',
      sendDefaultPii: false,
    });

    assert.equal(initResult, fakeClient);
    assert.deepEqual(breadcrumbCalls, [{ dom: false }]);
    assert.equal(tracingCalls, 1);
    assert.deepEqual(globalHandlerCalls, [{ onerror: false, onunhandledrejection: false }]);
    assert.equal(initCalls.length, 1);
    assert.deepEqual(initCalls[0].integrations, [
      'breadcrumbs:no-dom',
      'browser-tracing',
      'global-handlers:disabled',
    ]);
    assert.equal(adapter.getClient?.(), fakeClient);

    const err = new Error('adapter error');
    adapter.captureException?.(err, { tags: { scope: 'window.error', tab: 'squad' } });
    assert.deepEqual(capturedExceptions, [
      { exception: err, context: { tags: { scope: 'window.error', tab: 'squad' } } },
    ]);
  });

  test('R847: scrubSentryEvent drops ui.* and type="user" breadcrumbs across array and .values shapes while keeping non-UI breadcrumbs', () => {
    const arrayShapeEvent = {
      message: 'Squad drawer crash',
      breadcrumbs: [
        {
          type: 'ui',
          category: 'ui.input',
          message: 'input[aria-label="Search KVV Zelzate players"]',
        },
        {
          type: 'ui',
          category: 'ui.click',
          message: 'button[aria-label="Inspect Kevin De Bruyne"]',
        },
        {
          type: 'user',
          category: 'custom.interaction',
          message: 'button[aria-label="Promote Erling Haaland to cover slot"]',
        },
        {
          type: 'navigation',
          category: 'navigation',
          message: 'Navigated to /squad',
          data: {
            from: 'https://hub.example.com/?tab=hub#top',
            to: 'https://hub.example.com/squad?player=John',
          },
        },
        {
          type: 'http',
          category: 'fetch',
          message: 'POST /api/fm27/usage',
          data: { url: 'https://hub.example.com/api/fm27/usage?token=secret123' },
        },
      ],
    };

    const scrubbedArray = scrubSentryEvent(arrayShapeEvent);
    assert.ok(scrubbedArray);
    assert.equal(scrubbedArray.breadcrumbs.length, 2);
    assert.equal(scrubbedArray.breadcrumbs[0].category, 'navigation');
    assert.equal(scrubbedArray.breadcrumbs[0].data?.from, 'https://hub.example.com/');
    assert.equal(scrubbedArray.breadcrumbs[0].data?.to, 'https://hub.example.com/squad');
    assert.equal(scrubbedArray.breadcrumbs[1].category, 'fetch');
    assert.equal(scrubbedArray.breadcrumbs[1].data?.url, 'https://hub.example.com/api/fm27/usage');
    assert.doesNotMatch(
      JSON.stringify(scrubbedArray),
      /KVV Zelzate|Kevin De Bruyne|Erling Haaland/,
    );

    const valuesShapeEvent = {
      message: 'Snapshot diff crash',
      breadcrumbs: {
        values: [
          {
            type: 'ui',
            category: 'UI.click',
            message: 'button[aria-label="Move Jude Bellingham into mentoring group 1"]',
          },
          {
            type: 'USER',
            category: 'interaction',
            message: 'button[aria-label="Compare Bukayo Saka snapshot diff"]',
          },
          {
            type: 'default',
            category: 'console',
            message: 'Loaded kvv-zelzate-set-pieces-pack.fmf',
          },
        ],
      },
    };

    const scrubbedValues = scrubSentryEvent(valuesShapeEvent);
    assert.ok(scrubbedValues);
    assert.equal(scrubbedValues.breadcrumbs.values.length, 1);
    assert.equal(scrubbedValues.breadcrumbs.values[0].category, 'console');
    assert.equal(scrubbedValues.breadcrumbs.values[0].message, 'Loaded <export-file>');
    assert.doesNotMatch(
      JSON.stringify(scrubbedValues),
      /Jude Bellingham|Bukayo Saka|kvv-zelzate-set-pieces-pack\.fmf/,
    );
  });

  test('R847: client Sentry scrubbers sanitize contexts.trace.description, stack frame URLs, http.response.header.* attributes, and set-piece filenames', () => {
    const rawEvent = {
      message: 'Failed importing kvv-zelzate-set-pieces-pack.fmf and corner_near.acspr',
      exception: {
        values: [
          {
            type: 'Error',
            value: 'Unable to parse /Users/alice/KVV Zelzate Corners.dcspr',
            stacktrace: {
              frames: [
                {
                  filename: 'https://hub.example.com/assets/index.js?share=CANARY_TOKEN#line-42',
                  abs_path: 'https://hub.example.com/Users/alice/app.js?token=secret123#top',
                  function: 'resolveSlot ? fallbackSlot : primarySlot',
                  context_line: 'const target = flag ? "#section" : value;',
                },
              ],
            },
          },
        ],
      },
      contexts: {
        trace: {
          trace_id: '0123456789abcdef0123456789abcdef',
          description: 'GET /hub?share=CANARY_TOKEN&email=manager@example.com#panel',
          data: {
            'http.route': '/hub',
            'http.response.status_code': 200,
            'http.response.header.set-cookie': 'session=secret-cookie',
            'HTTP.RESPONSE.HEADER.Location': 'https://hub.example.com/?share=CANARY_TOKEN',
          },
        },
      },
    };

    const scrubbedEvent = scrubSentryEvent(rawEvent);
    assert.ok(scrubbedEvent);
    assert.equal(scrubbedEvent.message, 'Failed importing <export-file> and <export-file>');
    const frame = scrubbedEvent.exception.values[0].stacktrace.frames[0];
    assert.equal(frame.filename, 'https://hub.example.com/assets/index.js');
    assert.equal(frame.abs_path, 'https://hub.example.com/<user>/app.js');
    assert.equal(frame.function, 'resolveSlot ? fallbackSlot : primarySlot');
    assert.equal(frame.context_line, 'const target = flag ? "#section" : value;');

    const trace = scrubbedEvent.contexts.trace;
    assert.equal(trace.description, 'GET /hub');
    assert.equal(trace.data['http.route'], '/hub');
    assert.equal(trace.data['http.response.status_code'], 200);
    assert.equal('http.response.header.set-cookie' in trace.data, false);
    assert.equal('HTTP.RESPONSE.HEADER.Location' in trace.data, false);

    const scrubbedSpan = scrubSentrySpan({
      name: 'GET /api/fm27/usage?share=CANARY_TOKEN',
      attributes: {
        'http.response.status_code': 200,
        'http.request.header.authorization': 'Bearer secret-token',
        'http.response.header.set-cookie': 'sid=secret-cookie',
        'HTTP.RESPONSE.HEADER.X-Custom-Secret': 'should-not-leak',
      },
    });
    assert.equal(scrubbedSpan.name, 'GET /api/fm27/usage');
    assert.equal(scrubbedSpan.attributes['http.response.status_code'], 200);
    assert.equal('http.request.header.authorization' in scrubbedSpan.attributes, false);
    assert.equal('http.response.header.set-cookie' in scrubbedSpan.attributes, false);
    assert.equal('HTTP.RESPONSE.HEADER.X-Custom-Secret' in scrubbedSpan.attributes, false);
    assert.doesNotMatch(
      JSON.stringify({ scrubbedEvent, scrubbedSpan }),
      /CANARY_TOKEN|secret-cookie|should-not-leak|kvv-zelzate|corner_near\.acspr|KVV Zelzate Corners\.dcspr/,
    );
  });

  test('scrubSentryEvent scrubs .json backup and image filenames from messages, exceptions, and breadcrumbs', () => {
    const rawEvent = {
      message: 'Failed to read "KVV Zelzate Tactics.png" and kvv-zelzate-backup.json',
      exception: {
        values: [
          {
            type: 'Error',
            value:
              'Cannot parse C:\\Users\\alice\\Wrexham Backup 2026.JSON or /Users/alice/Pictures/Squad Screen.HEIC',
          },
        ],
      },
      breadcrumbs: [
        {
          category: 'import',
          message: 'Loaded photo.jpg, card.jpeg, badge.webp, and replay.gif',
        },
      ],
    };

    const scrubbed = scrubSentryEvent(rawEvent);
    assert.ok(scrubbed);
    assert.equal(scrubbed.message, 'Failed to read "<image-file>" and <backup-file>');
    assert.equal(
      scrubbed.exception.values[0].value,
      'Cannot parse C:\\<user>\\<backup-file> or /<user>/Pictures/<image-file>',
    );
    assert.equal(
      scrubbed.breadcrumbs[0].message,
      'Loaded <image-file>, <image-file>, <image-file>, and <image-file>',
    );
    assert.doesNotMatch(
      JSON.stringify(scrubbed),
      /KVV Zelzate|kvv-zelzate|Wrexham Backup|Squad Screen|photo\.jpg|card\.jpeg|badge\.webp|replay\.gif|\.(?:json|png|jpg|jpeg|webp|gif|heic)\b/i,
    );
  });

  test('R848: allows all three Tactics surface events and drops free-text or invalid properties', () => {
    const newEvents = [
      'tactics_blueprint_toggled',
      'tactics_blueprint_action',
      'tactics_blueprint_overrides_reset',
      'tactics_companion_mode_toggled',
      'tactics_companion_wake_lock_toggled',
      'tactics_companion_checklist_toggled',
      'tactics_companion_checklist_reset',
      'tactics_fit_drawer_toggled',
      'tactics_fit_view_changed',
      'tactics_fit_shape_applied',
      'tactics_preset_instructions_updated',
      'tactics_preset_instructions_reset',
    ] as const;

    for (const event of newEvents) {
      assert.equal(
        isAllowListedAnalyticsEvent(event),
        true,
        `Expected ${event} to be allow-listed`,
      );
    }

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_blueprint_toggled', {
        expanded: true,
        has_last_match: true,
        saved_tactic_count: 3,
        tactic_name: 'KVV Zelzate Gegenpress',
        opponent: 'Club Brugge',
      }),
      { expanded: true, has_last_match: true, saved_tactic_count: 3 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_blueprint_action', {
        action: 'role_confirmed',
        phase: 'oop',
        player_name: 'Kevin De Bruyne',
      }),
      { action: 'role_confirmed', phase: 'oop' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('tactics_blueprint_action', {
        action: 'invalid_action',
        phase: 'invalid_phase',
      }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_blueprint_overrides_reset', {
        cleared_count: 4,
        club_name: 'KVV Zelzate',
      }),
      { cleared_count: 4 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_companion_mode_toggled', {
        enabled: true,
        fixture: 'vs Lommel',
      }),
      { enabled: true },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_companion_wake_lock_toggled', {
        enabled: true,
        supported: false,
      }),
      { enabled: true, supported: false },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_companion_checklist_toggled', {
        checked: true,
        checked_count: 2,
        item_label: 'Check opponent wingers',
      }),
      { checked: true, checked_count: 2 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_companion_checklist_reset', {
        cleared_count: 3,
      }),
      { cleared_count: 3 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_fit_drawer_toggled', {
        expanded: true,
        formation: '4-3-3 DM Wide',
      }),
      { expanded: true },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_fit_view_changed', {
        view: 'retraining',
        candidate_count: 5,
        club: 'KVV Zelzate',
      }),
      { view: 'retraining', candidate_count: 5 },
    );
    assert.equal(
      sanitizeAnalyticsProperties('tactics_fit_view_changed', {
        view: 'other',
        candidate_count: -1,
      }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_fit_shape_applied', {
        rank: 1,
        is_top_ranked: true,
        sharpness_filter_active: false,
        shape: '4-2-3-1 DM AM Wide',
      }),
      { rank: 1, is_top_ranked: true, sharpness_filter_active: false },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_preset_instructions_updated', {
        action: 'instruction_toggled',
        phase: 'inPossession',
        active_instruction_count: 6,
        instruction_label: 'Work Ball Into Box',
        mentality: 'Positive',
      }),
      { action: 'instruction_toggled', phase: 'inPossession', active_instruction_count: 6 },
    );

    assert.equal(
      sanitizeAnalyticsProperties('tactics_preset_instructions_reset', {
        preset_name: 'Home Control',
      }),
      undefined,
    );
  });

  test('R849: allows recruitment dossier, replacement, quote, DNA, mentoring editor, and training audit events plus new storage_write_failed stores while stripping PII', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r849_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    for (const store of ['shortlist_agent_quotes', 'club_dna_weights', 'mentoring_plan'] as const) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('storage_write_failed', {
          store,
          operation: 'put',
          clubName: 'Secret FC',
        }),
        { store, operation: 'put' },
      );
    }

    assert.deepEqual(
      sanitizeAnalyticsProperties('scout_dossier_tab_changed', {
        tab: 'attributes',
        playerName: 'Victor Osimhen',
      }),
      { tab: 'attributes' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('scout_dossier_tab_changed', { tab: 'invalid' }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('scout_dossier_analyst_handoff', {
        has_verified_quote: true,
        prompt: 'Should we sign him?',
      }),
      { has_verified_quote: true },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('similar_replacements_filtered', {
        filter: 'budget_ready',
        result_count: 4,
        departingPlayer: 'John Doe',
      }),
      { filter: 'budget_ready', result_count: 4 },
    );
    assert.equal(
      sanitizeAnalyticsProperties('similar_replacements_filtered', {
        filter: 'unknown',
        result_count: -1,
      }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('similar_replacement_action', {
        action: 'compare',
        is_budget_ready: false,
        targetName: 'Lukas Bergstrom',
      }),
      { action: 'compare', is_budget_ready: false },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('agent_quote_saved', {
        interest: 'not_interested',
        deal_type: 'loan_1yr',
        has_dismiss_reason: true,
        has_notes: false,
        is_update: true,
        quotedWagePw: 12000,
        notes: 'Too expensive',
      }),
      {
        interest: 'not_interested',
        deal_type: 'loan_1yr',
        has_dismiss_reason: true,
        has_notes: false,
        is_update: true,
      },
    );

    assert.equal(
      sanitizeAnalyticsProperties('agent_quote_cleared', { targetName: 'Player X' }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('club_dna_weights_updated', {
        is_default: false,
        physicalIntensity: 40,
      }),
      { is_default: false },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('mentoring_plan_saved', {
        group_count: 3,
        applied_count: 2,
        cleared_to_auto: false,
        groupLabel: 'Senior Mentors',
      }),
      { group_count: 3, applied_count: 2, cleared_to_auto: false },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('mentoring_plan_reset', {
        had_saved_plan: true,
        group_count: 2,
        clubName: 'KVV Zelzate',
      }),
      { had_saved_plan: true, group_count: 2 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('mentoring_plan_copied', {
        succeeded: false,
        group_count: 2,
        errorText: 'NotAllowedError',
      }),
      { succeeded: false, group_count: 2 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('mentoring_plan_analyst_handoff', {
        group_count: 3,
        has_custom_plan: true,
      }),
      { group_count: 3, has_custom_plan: true },
    );

    for (const action of [
      'enter_edit',
      'group_added',
      'group_deleted',
      'group_renamed',
      'player_reassigned',
      'member_role_toggled',
      'applied_toggled',
      'draft_discarded',
    ] as const) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('mentoring_plan_edited', {
          action,
          group_count: 2,
          customLabel: 'Midfield Engine',
        }),
        { action, group_count: 2 },
      );
    }
    assert.equal(
      sanitizeAnalyticsProperties('mentoring_plan_edited', { action: 'invalid', group_count: -1 }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('training_audit_filtered', {
        control: 'search',
        unit: 'u21',
        flagged_only: true,
        has_search: true,
        result_count: 3,
        searchQuery: 'Marcus Rashford',
      }),
      {
        control: 'search',
        unit: 'u21',
        flagged_only: true,
        has_search: true,
        result_count: 3,
      },
    );

    captureEvent('scout_dossier_tab_changed', { tab: 'compare' });
    captureEvent('training_audit_filtered', {
      control: 'unit',
      unit: 'first',
      flagged_only: false,
      has_search: false,
      result_count: 5,
    });
    assert.equal(captured.length, 2);

    setUsageSignalsEnabled(false);
    captureEvent('mentoring_plan_saved', {
      group_count: 1,
      applied_count: 0,
      cleared_to_auto: false,
    });
    assert.equal(captured.length, 2);
  });

  test('deduplicates per-tab singleton lifecycle events (pwa_app_installed) across post-init, pre-init queue, opt-out, and test reset', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const createLoader = () => ({
      loadPostHog: async () => ({
        init: () => {},
        capture: (event: string, properties?: Record<string, unknown>) => {
          captured.push({ event, properties });
        },
        opt_out_capturing: () => {},
        opt_in_capturing: () => {},
      }),
    });

    // 1. Pre-init queue dedup: multiple pwa_app_installed calls before init flush only once
    captureEvent('pwa_app_installed');
    captureEvent('pwa_app_installed');
    // Non-singleton events pass through without deduplication
    captureEvent('pwa_install_prompt_available');
    captureEvent('pwa_install_prompt_available');

    await initTelemetry({ posthogKey: 'phc_singleton_dedup_key' }, createLoader());
    assert.deepEqual(
      captured.map((entry) => entry.event),
      ['pwa_app_installed', 'pwa_install_prompt_available', 'pwa_install_prompt_available'],
    );

    // 2. Post-init dedup: subsequent pwa_app_installed in the same tab is ignored
    captureEvent('pwa_app_installed');
    captureEvent('pwa_install_prompt_outcome', { outcome: 'accepted' });
    captureEvent('pwa_install_prompt_outcome', { outcome: 'dismissed' });
    assert.deepEqual(
      captured.map((entry) => entry.event),
      [
        'pwa_app_installed',
        'pwa_install_prompt_available',
        'pwa_install_prompt_available',
        'pwa_install_prompt_outcome',
        'pwa_install_prompt_outcome',
      ],
    );

    // 3. Reset clears singleton dedup state
    resetTelemetryStateForTests();
    captured.length = 0;

    // 4. Opt-out / blocked calls do NOT mark singleton event as emitted
    setUsageSignalsEnabled(false, storage);
    captureEvent('pwa_app_installed');
    await initTelemetry({ posthogKey: 'phc_singleton_optout_key' }, createLoader());
    assert.equal(captured.length, 0);

    // Opting back in allows pwa_app_installed to emit once
    setUsageSignalsEnabled(true, storage);
    await new Promise((resolve) => setTimeout(resolve, 0));
    captureEvent('pwa_app_installed');
    captureEvent('pwa_app_installed');
    assert.deepEqual(
      captured.map((entry) => entry.event),
      ['pwa_app_installed'],
    );

    // 5. Pre-init queue cleared by opt-out does NOT block later opt-in emission
    resetTelemetryStateForTests();
    captured.length = 0;
    captureEvent('pwa_app_installed');
    setUsageSignalsEnabled(false, storage);
    await initTelemetry({ posthogKey: 'phc_singleton_queue_optout_key' }, createLoader());
    assert.equal(captured.length, 0);
    setUsageSignalsEnabled(true, storage);
    await new Promise((resolve) => setTimeout(resolve, 0));
    captureEvent('pwa_app_installed');
    captureEvent('pwa_app_installed');
    assert.deepEqual(
      captured.map((entry) => entry.event),
      ['pwa_app_installed'],
    );

    // 6. Unconfigured PostHog key does NOT mark singleton event as emitted
    resetTelemetryStateForTests();
    captured.length = 0;
    await initTelemetry({}, createLoader());
    captureEvent('pwa_app_installed');
    assert.equal(captured.length, 0);
  });

  test('Player Leaders view_mode, filter, and drilldown events sanitize strictly and honor opt-out', async () => {
    assert.deepEqual(
      sanitizeAnalyticsProperties('league_report_view_changed', {
        view_mode: 'player_leaders',
        clubName: 'KVV Zelzate',
      }),
      { view_mode: 'player_leaders' },
    );

    assert.equal(isAllowListedAnalyticsEvent('league_player_leaders_filtered'), true);
    assert.equal(isAllowListedAnalyticsEvent('league_player_leaders_drilldown'), true);

    assert.deepEqual(
      sanitizeAnalyticsProperties('league_player_leaders_filtered', {
        control: 'metric',
        scope: 'my_club',
        position: 'FWD',
        min_minutes: 450,
        metric: 'finishing_vs_xg',
        result_count: 14,
        playerName: 'Hidden Name',
        clubName: 'Hidden Club',
      }),
      {
        control: 'metric',
        scope: 'my_club',
        position: 'FWD',
        min_minutes: 450,
        metric: 'finishing_vs_xg',
        result_count: 14,
      },
    );
    assert.equal(
      sanitizeAnalyticsProperties('league_player_leaders_filtered', {
        control: 'invalid',
        scope: 'unknown',
        position: 'WB',
        min_minutes: -10,
        metric: 'raw_ca',
        result_count: -1,
      }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('league_player_leaders_drilldown', {
        surface: 'table_row',
        source: 'external',
        metric: 'peer_adjusted_rating',
        playerUid: 12345,
        playerName: 'External Target',
      }),
      {
        surface: 'table_row',
        source: 'external',
        metric: 'peer_adjusted_rating',
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('league_player_leaders_drilldown', {
        surface: 'summary_card',
        source: 'my_club',
        metric: 'top_scorers',
      }),
      {
        surface: 'summary_card',
        source: 'my_club',
        metric: 'top_scorers',
      },
    );
    assert.equal(
      sanitizeAnalyticsProperties('league_player_leaders_drilldown', {
        surface: 'modal',
        source: 'rival',
        metric: 'invalid_metric',
      }),
      undefined,
    );

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_player_leaders_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('league_report_view_changed', { view_mode: 'player_leaders' });
    captureEvent('league_player_leaders_filtered', {
      control: 'scope',
      scope: 'external',
      position: 'ALL',
      min_minutes: 450,
      metric: 'finishing_vs_xg',
      result_count: 9,
    });
    captureEvent('league_player_leaders_drilldown', {
      surface: 'table_row',
      source: 'external',
      metric: 'finishing_vs_xg',
    });
    assert.equal(captured.length, 3);
    assert.equal(captured[0].properties?.view_mode, 'player_leaders');

    setUsageSignalsEnabled(false, storage);
    captureEvent('league_report_view_changed', { view_mode: 'player_leaders' });
    captureEvent('league_player_leaders_filtered', {
      control: 'reset',
      scope: 'everyone',
      position: 'ALL',
      min_minutes: 0,
      metric: 'finishing_vs_xg',
      result_count: 20,
    });
    captureEvent('league_player_leaders_drilldown', {
      surface: 'summary_card',
      source: 'my_club',
      metric: 'finishing_vs_xg',
    });
    assert.equal(captured.length, 3);
  });

  test('R905: Player Spotlight, Save Chronicle scope/spells, Wage Audit/Finance Scenarios, and Match Log personalization events sanitize strictly and honor opt-out', async () => {
    // 1. Player Spotlight
    assert.deepEqual(
      sanitizeAnalyticsProperties('season_recap_spotlight_interacted', {
        action: 'scope_changed',
        scope: 'loaned_out',
        input_method: 'toggle',
        playerName: 'Secret Player',
        playerUid: 12345,
      }),
      {
        action: 'scope_changed',
        scope: 'loaned_out',
        input_method: 'toggle',
      },
    );
    assert.equal(
      sanitizeAnalyticsProperties('season_recap_spotlight_interacted', {
        action: 'invalid_action',
        scope: 'invalid_scope',
        input_method: 'voice',
      }),
      undefined,
    );

    // 2. Save Chronicle career scope, Road to Here, and export scope
    assert.deepEqual(
      sanitizeAnalyticsProperties('chronicle_scope_changed', {
        scope: 'all',
        spell_count: 3,
        clubName: 'KVV Zelzate',
      }),
      { scope: 'all', spell_count: 3 },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('chronicle_spell_filter_changed', {
        action: 'selected',
        source: 'spell_card',
        is_current_club: false,
        spell_count: 3,
        spellId: 'kvv-zelzate-1',
        chapterTitle: 'Title Run',
      }),
      {
        action: 'selected',
        source: 'spell_card',
        is_current_club: false,
        spell_count: 3,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('report_exported', {
        report_kind: 'save_chronicle',
        format: 'html',
        chronicle_scope: 'all',
        clubName: 'KVV Zelzate',
      }),
      {
        report_kind: 'save_chronicle',
        format: 'html',
        chronicle_scope: 'all',
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('report_export_failed', {
        report_kind: 'save_chronicle',
        format: 'markdown',
        stage: 'download',
        chronicle_scope: 'club',
      }),
      {
        report_kind: 'save_chronicle',
        format: 'markdown',
        stage: 'download',
        chronicle_scope: 'club',
      },
    );

    // 3. Wage audit, finance handoff, and runway scenarios
    assert.deepEqual(
      sanitizeAnalyticsProperties('wage_audit_tab_changed', {
        tab: 'surplus',
        clubName: 'Secret FC',
      }),
      { tab: 'surplus' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('wage_audit_player_selected', {
        tab: 'overpaid',
        role_bucket: 'Surplus',
        is_overpaid: true,
        playerName: 'Stripped Name',
        wagePw: 50000,
      }),
      { tab: 'overpaid', role_bucket: 'Surplus', is_overpaid: true },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('wage_audit_player_selected', {
        tab: 'best',
        value_tier: 'bargain',
      }),
      { tab: 'best', value_tier: 'bargain' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('window_transfer_plan_finances_opened', {
        move_count: 4,
        budget_status: 'on_track',
        is_demo_mode: false,
        clubName: 'Stripped FC',
      }),
      { move_count: 4, budget_status: 'on_track', is_demo_mode: false },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('finance_scenario_projected', {
        has_wage_delta: true,
        has_sponsorship_delta: false,
        has_fee_out: true,
        has_fee_in: false,
        active_input_count: 2,
        status_after: 'Warning',
        rawAmount: 500000,
      }),
      {
        has_wage_delta: true,
        has_sponsorship_delta: false,
        has_fee_out: true,
        has_fee_in: false,
        active_input_count: 2,
        status_after: 'Warning',
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('finance_scenario_reset', {
        active_input_count: 2,
        wageDeltaWeekly: 1000,
      }),
      { active_input_count: 2 },
    );

    // 4. Match Log Saved Record Tables, Manager Notes, and saved_match_tables store
    assert.deepEqual(
      sanitizeAnalyticsProperties('match_log_saved_table_action', {
        action: 'saved',
        saved_count: 2,
        has_opponent_filter: true,
        has_formation_filter: false,
        tableName: 'Home vs Brugge',
        opponentName: 'Club Brugge',
      }),
      {
        action: 'saved',
        saved_count: 2,
        has_opponent_filter: true,
        has_formation_filter: false,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('match_log_manager_note_updated', {
        action: 'saved',
        surface: 'quick_note',
        had_existing_note: false,
        note_length_bucket: 'short',
        managerNote: 'Switched to 4-2-3-1 at half-time',
      }),
      {
        action: 'saved',
        surface: 'quick_note',
        had_existing_note: false,
        note_length_bucket: 'short',
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('storage_write_failed', {
        store: 'saved_match_tables',
        operation: 'put',
        tableName: 'Stripped Table',
      }),
      { store: 'saved_match_tables', operation: 'put' },
    );

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r905_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('season_recap_spotlight_interacted', {
      action: 'player_stepped',
      scope: 'squad',
      input_method: 'keyboard',
    });
    captureEvent('chronicle_scope_changed', { scope: 'all', spell_count: 2 });
    captureEvent('wage_audit_tab_changed', { tab: 'best' });
    captureEvent('match_log_saved_table_action', {
      action: 'applied',
      saved_count: 1,
      has_opponent_filter: false,
      has_formation_filter: true,
    });
    assert.equal(captured.length, 4);

    // Opt-out suppresses all new events
    setUsageSignalsEnabled(false, storage);
    captureEvent('season_recap_spotlight_interacted', {
      action: 'profile_opened',
      scope: 'squad',
    });
    captureEvent('chronicle_spell_filter_changed', {
      action: 'cleared',
      source: 'reset_button',
      is_current_club: true,
      spell_count: 2,
    });
    captureEvent('finance_scenario_projected', {
      has_wage_delta: true,
      has_sponsorship_delta: false,
      has_fee_out: false,
      has_fee_in: false,
      active_input_count: 1,
      status_after: 'Healthy',
    });
    captureEvent('match_log_manager_note_updated', {
      action: 'cleared',
      surface: 'edit_form',
      had_existing_note: true,
      note_length_bucket: 'empty',
    });
    assert.equal(captured.length, 4);
  });

  test('TS-to-runtime enum parity: every string-literal union in AnalyticsEventProperties matches ANALYTICS_EVENT_CATALOG', () => {
    const catalogSource = readFileSync(new URL('./telemetryCatalog.ts', import.meta.url), 'utf8');
    const parsed = parseSync('telemetryCatalog.ts', catalogSource);
    assert.equal(
      parsed.errors.length,
      0,
      `Failed to parse telemetryCatalog.ts: ${parsed.errors.map((e) => e.message).join('; ')}`,
    );

    type AstNode = Record<string, unknown>;
    const typeAliases = new Map<string, AstNode>();
    const constStringArrays = new Map<string, readonly string[]>([
      ['USAGE_SECTIONS', USAGE_SECTIONS],
      ['USAGE_FEATURES', USAGE_FEATURES],
      ['USAGE_TRANSPORTS', USAGE_TRANSPORTS],
    ]);

    const unwrapExpr = (node: AstNode | null | undefined): AstNode | null => {
      let cur = node ?? null;
      while (
        cur &&
        (cur.type === 'TSAsExpression' ||
          cur.type === 'TSTypeAssertion' ||
          cur.type === 'TSSatisfiesExpression' ||
          cur.type === 'ParenthesizedExpression')
      ) {
        cur = (cur.expression as AstNode | null) ?? null;
      }
      return cur;
    };

    const body = parsed.program.body as unknown as AstNode[];
    for (const stmt of body) {
      const decl =
        stmt.type === 'ExportNamedDeclaration' ? (stmt.declaration as AstNode | null) : stmt;
      if (!decl) continue;
      if (decl.type === 'TSTypeAliasDeclaration') {
        const id = decl.id as AstNode;
        typeAliases.set(String(id.name), decl.typeAnnotation as AstNode);
      } else if (decl.type === 'VariableDeclaration') {
        for (const declarator of (decl.declarations as AstNode[]) ?? []) {
          const id = declarator.id as AstNode;
          const init = unwrapExpr(declarator.init as AstNode | null);
          if (id?.type === 'Identifier' && init?.type === 'ArrayExpression') {
            const elements = (init.elements as Array<AstNode | null>) ?? [];
            const strings: string[] = [];
            if (
              elements.length > 0 &&
              elements.every((el) => el?.type === 'Literal' && typeof el.value === 'string')
            ) {
              for (const el of elements) {
                strings.push(String(el?.value));
              }
              constStringArrays.set(String(id.name), strings);
            }
          }
        }
      }
    }

    const resolveStringUnion = (node: AstNode | null | undefined): string[] | null => {
      if (!node) return null;
      if (node.type === 'TSParenthesizedType') {
        return resolveStringUnion(node.typeAnnotation as AstNode);
      }
      if (node.type === 'TSLiteralType') {
        const lit = node.literal as AstNode;
        if (lit?.type === 'Literal' && typeof lit.value === 'string') {
          return [lit.value];
        }
        return null;
      }
      if (node.type === 'TSUnionType') {
        const values: string[] = [];
        for (const member of (node.types as AstNode[]) ?? []) {
          if (member.type === 'TSUndefinedKeyword' || member.type === 'TSNullKeyword') {
            continue;
          }
          const resolved = resolveStringUnion(member);
          if (!resolved) return null;
          values.push(...resolved);
        }
        return values.length > 0 ? values : null;
      }
      if (node.type === 'TSTypeReference') {
        const typeName = node.typeName as AstNode;
        const name = typeName?.type === 'Identifier' ? String(typeName.name) : '';
        if (name === 'UsageSection') return [...USAGE_SECTIONS];
        if (name === 'UsageFeature') return [...USAGE_FEATURES];
        if (name === 'UsageTransport') return [...USAGE_TRANSPORTS];
        if (typeAliases.has(name)) {
          return resolveStringUnion(typeAliases.get(name));
        }
        return null;
      }
      if (node.type === 'TSIndexedAccessType') {
        const objType = node.objectType as AstNode;
        const idxType = node.indexType as AstNode;
        if (
          idxType?.type === 'TSNumberKeyword' &&
          objType?.type === 'TSTypeQuery' &&
          (objType.exprName as AstNode)?.type === 'Identifier'
        ) {
          const arrName = String((objType.exprName as AstNode).name);
          const arr = constStringArrays.get(arrName);
          if (arr) return [...arr];
        }
        return null;
      }
      return null;
    };

    const propsType = typeAliases.get('AnalyticsEventProperties');
    assert.ok(propsType && propsType.type === 'TSTypeLiteral', 'Expected AnalyticsEventProperties');

    let checkedEnumFields = 0;
    const mismatches: string[] = [];
    const seenEvents = new Set<string>();

    const getKeyName = (keyNode: AstNode): string => {
      if (keyNode.type === 'Identifier') return String(keyNode.name);
      if (keyNode.type === 'Literal') return String(keyNode.value);
      return '';
    };

    for (const member of (propsType.members as AstNode[]) ?? []) {
      if (member.type !== 'TSPropertySignature') continue;
      const eventName = getKeyName(member.key as AstNode);
      seenEvents.add(eventName);
      const runtimeSchema = ANALYTICS_EVENT_CATALOG[eventName as AnalyticsEventName];
      if (!runtimeSchema) {
        mismatches.push(
          `Event "${eventName}" exists in AnalyticsEventProperties but not in ANALYTICS_EVENT_CATALOG`,
        );
        continue;
      }

      const eventTypeAnn = (member.typeAnnotation as AstNode | null)?.typeAnnotation as
        AstNode | undefined;
      const tsEnumProps = new Set<string>();

      if (eventTypeAnn?.type === 'TSTypeLiteral') {
        for (const propMember of (eventTypeAnn.members as AstNode[]) ?? []) {
          if (propMember.type !== 'TSPropertySignature') continue;
          const propName = getKeyName(propMember.key as AstNode);
          const propTypeNode = (propMember.typeAnnotation as AstNode | null)?.typeAnnotation as
            AstNode | undefined;
          const tsValues = resolveStringUnion(propTypeNode);
          if (!tsValues) continue;

          tsEnumProps.add(propName);
          checkedEnumFields += 1;
          const runtimeRule = runtimeSchema[propName];
          if (!Array.isArray(runtimeRule)) {
            mismatches.push(
              `${eventName}.${propName}: TS defines enum [${tsValues.join(', ')}] but runtime rule is ${JSON.stringify(runtimeRule)}`,
            );
            continue;
          }
          const tsSorted = [...new Set(tsValues)].sort();
          const runtimeSorted = [...new Set(runtimeRule)].sort();
          if (JSON.stringify(tsSorted) !== JSON.stringify(runtimeSorted)) {
            const missingInRuntime = tsSorted.filter((v) => !runtimeSorted.includes(v));
            const extraInRuntime = runtimeSorted.filter((v) => !tsSorted.includes(v));
            mismatches.push(
              `${eventName}.${propName}: enum mismatch (missing in runtime: [${missingInRuntime.join(', ')}]; extra in runtime: [${extraInRuntime.join(', ')}])`,
            );
          }
        }
      }

      for (const [propName, runtimeRule] of Object.entries(runtimeSchema)) {
        if (Array.isArray(runtimeRule) && !tsEnumProps.has(propName)) {
          mismatches.push(
            `${eventName}.${propName}: runtime defines enum [${runtimeRule.join(', ')}] without matching TS string-literal union`,
          );
        }
      }
    }

    for (const eventName of Object.keys(ANALYTICS_EVENT_CATALOG)) {
      if (!seenEvents.has(eventName)) {
        mismatches.push(
          `Event "${eventName}" exists in ANALYTICS_EVENT_CATALOG but not in AnalyticsEventProperties`,
        );
      }
    }

    assert.ok(checkedEnumFields > 50, `Expected >50 enum fields checked, got ${checkedEnumFields}`);
    assert.deepEqual(
      mismatches,
      [],
      `TS-to-runtime enum parity failures:\n${mismatches.join('\n')}`,
    );
  });

  test('allow-lists player_card report kind, onboarding_help_interacted, and upload_friction_event while rejecting invalid enums and stripping PII', () => {
    assert.deepEqual(
      sanitizeAnalyticsProperties('report_exported', {
        report_kind: 'player_card',
        format: 'png',
        playerName: 'Kylian Mbappe',
        clubName: 'KVV Zelzate',
      }),
      { report_kind: 'player_card', format: 'png' },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('report_export_failed', {
        report_kind: 'player_card',
        format: 'png',
        stage: 'render',
        fileName: 'mbappe.png',
      }),
      { report_kind: 'player_card', format: 'png', stage: 'render' },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('onboarding_help_interacted', {
        action: 'save_location_guide',
        surface: 'hub_onboarding_card',
        viewport_class: 'desktop',
        decode_target: 'local',
        enabled: true,
        clubName: 'KVV Zelzate',
      }),
      {
        action: 'save_location_guide',
        surface: 'hub_onboarding_card',
        viewport_class: 'desktop',
        decode_target: 'local',
        enabled: true,
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('onboarding_help_interacted', {
        action: 'invalid_action',
        surface: 'unknown_surface',
        viewport_class: 'tablet',
        decode_target: 'cloud',
        enabled: 'yes',
      }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('upload_friction_event', {
        action: 'stall_tip_shown',
        device_class: 'mobile',
        transport: 'server_upload',
        pause_reason: 'offline',
        progress_bucket: '25_49',
        fileName: 'KVV Zelzate.fm',
      }),
      {
        action: 'stall_tip_shown',
        device_class: 'mobile',
        transport: 'server_upload',
        pause_reason: 'offline',
        progress_bucket: '25_49',
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('upload_friction_event', {
        action: 'bogus_action',
        device_class: 'tv',
        transport: 'ftp',
        pause_reason: 'timeout',
        progress_bucket: '100',
      }),
      undefined,
    );
  });

  test('runTrackedReportExport emits report_exported on true, report_export_failed on false or throw, and honors opt-out and ?share= mode', async () => {
    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ error: unknown; context?: unknown }> = [];

    await initTelemetry(
      { posthogKey: 'phc_inline_export_helper', sentryDsn: 'https://key@sentry.io/42' },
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
            capturedExceptions.push({ error, context });
          },
        }),
      },
    );

    // 1. Sync success
    const syncOk = runTrackedReportExport(
      {
        reportKind: 'shortlist',
        format: 'csv',
        scope: 'shortlist.csv_export',
        failureStage: 'download',
      },
      () => true,
    );
    assert.deepEqual(syncOk, { ok: true });

    // 2. Async false-return failure (render stage)
    const asyncFail = await runTrackedReportExport(
      {
        reportKind: 'player_card',
        format: 'png',
        scope: 'player_detail.card_export',
        failureStage: 'render',
      },
      async () => false,
    );
    assert.deepEqual(asyncFail, { ok: false, stage: 'render' });

    // 3. Async thrown error (prepare stage)
    const asyncThrow = await runTrackedReportExport(
      {
        reportKind: 'squad',
        format: 'csv',
        scope: 'squad_list.csv_export',
        failureStage: 'download',
        prepareStage: 'prepare',
      },
      async () => {
        throw new Error('chunk load failed');
      },
    );
    assert.deepEqual(asyncThrow, { ok: false, stage: 'prepare' });

    assert.equal(capturedEvents.length, 3);
    assert.equal(capturedEvents[0].event, 'report_exported');
    assert.equal(capturedEvents[0].properties?.report_kind, 'shortlist');
    assert.equal(capturedEvents[0].properties?.format, 'csv');

    assert.equal(capturedEvents[1].event, 'report_export_failed');
    assert.equal(capturedEvents[1].properties?.report_kind, 'player_card');
    assert.equal(capturedEvents[1].properties?.format, 'png');
    assert.equal(capturedEvents[1].properties?.stage, 'render');

    assert.equal(capturedEvents[2].event, 'report_export_failed');
    assert.equal(capturedEvents[2].properties?.report_kind, 'squad');
    assert.equal(capturedEvents[2].properties?.format, 'csv');
    assert.equal(capturedEvents[2].properties?.stage, 'prepare');

    assert.equal(capturedExceptions.length, 2);

    // 4. Opt-out suppresses both PostHog and Sentry
    setUsageSignalsEnabled(false);
    const optedOutOk = runTrackedReportExport(
      {
        reportKind: 'shortlist',
        format: 'csv',
        scope: 'shortlist.csv_export',
        failureStage: 'download',
      },
      () => true,
    );
    const optedOutFail = runTrackedReportExport(
      {
        reportKind: 'shortlist',
        format: 'csv',
        scope: 'shortlist.csv_export',
        failureStage: 'download',
      },
      () => false,
    );
    assert.deepEqual(optedOutOk, { ok: true });
    assert.deepEqual(optedOutFail, { ok: false, stage: 'download' });
    assert.equal(capturedEvents.length, 3);
    assert.equal(capturedExceptions.length, 2);
  });

  test('Batch 2 telemetry catalog validates all 19 new events, strips PII, and enforces opt-out', async () => {
    const batch2Events: AnalyticsEventName[] = [
      'player_detail_tab_changed',
      'recruitment_shortlist_players_added',
      'recruitment_shortlist_players_removed',
      'compare_sheet_opened',
      'compare_view_tab_changed',
      'compare_third_slot_changed',
      'compare_analyst_handoff',
      'knowledge_base_tab_changed',
      'knowledge_base_filtered',
      'knowledge_base_replacement_jumped',
      'personal_playbook_activated',
      'personal_playbook_editor_opened',
      'personal_playbook_saved',
      'personal_playbook_deleted',
      'shortlist_market_lens_changed',
      'staff_hire_targets_filtered',
      'job_market_filtered',
      'job_market_vacancy_selected',
      'tactics_formation_preset_changed',
    ];

    for (const eventName of batch2Events) {
      assert.equal(
        isAllowListedAnalyticsEvent(eventName),
        true,
        `Expected ${eventName} to be allow-listed`,
      );
      assert.ok(ANALYTICS_EVENT_CATALOG[eventName], `Expected ${eventName} in catalog`);
    }

    // Extended AnalystPromptSourceValue and StorageWriteStoreValue
    for (const promptSource of ['compare_tray', 'squad_compare', 'quick_compare'] as const) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('analyst_prompt_submitted', {
          prompt_source: promptSource,
          prompt: 'Compare Jude Bellingham and Pedri',
        }),
        { prompt_source: promptSource },
      );
    }

    assert.deepEqual(
      sanitizeAnalyticsProperties('storage_write_failed', {
        store: 'personal_playbook',
        operation: 'put',
        playbookTitle: 'My Secret Tactic',
      }),
      { store: 'personal_playbook', operation: 'put' },
    );

    // Part 1: Player detail, shortlist membership, and compare workflows
    assert.deepEqual(
      sanitizeAnalyticsProperties('player_detail_tab_changed', {
        tab: 'attributes',
        playerName: 'Kylian Mbappe',
        playerId: 12345,
      }),
      { tab: 'attributes' },
    );
    assert.equal(
      sanitizeAnalyticsProperties('player_detail_tab_changed', { tab: 'bio' }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('recruitment_shortlist_players_added', {
        added_count: 3,
        shortlist_size_after: 12,
        is_bulk: true,
        listName: 'Summer Targets',
      }),
      { added_count: 3, shortlist_size_after: 12, is_bulk: true },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('recruitment_shortlist_players_removed', {
        removed_count: 1,
        shortlist_size_after: 11,
        is_bulk: false,
        playerName: 'Bukayo Saka',
      }),
      { removed_count: 1, shortlist_size_after: 11, is_bulk: false },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('compare_sheet_opened', {
        surface: 'quick_compare_shortlist',
        player_count: 2,
        clubName: 'Arsenal',
      }),
      { surface: 'quick_compare_shortlist', player_count: 2 },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('compare_view_tab_changed', {
        surface: 'squad_compare',
        tab: 'radar',
        playerName: 'Declan Rice',
      }),
      { surface: 'squad_compare', tab: 'radar' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('compare_third_slot_changed', {
        action: 'added',
        has_compare_tray: true,
        playerId: 99,
      }),
      { action: 'added', has_compare_tray: true },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('compare_analyst_handoff', {
        surface: 'compare_tray',
        player_count: 2,
        prompt: 'Who is better?',
      }),
      { surface: 'compare_tray', player_count: 2 },
    );

    // Part 2: Knowledge Base & Personal Playbook
    assert.deepEqual(
      sanitizeAnalyticsProperties('knowledge_base_tab_changed', {
        tab: 'playbook',
        source: 'deep_link',
        query: '__playbook__',
      }),
      { tab: 'playbook', source: 'deep_link' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('knowledge_base_filtered', {
        tab: 'mechanics',
        control: 'tier',
        category: 'All',
        tier: 'developer-primary',
        status: 'all',
        has_search: false,
        result_count: 10,
        searchQuery: 'gegenpress',
      }),
      {
        tab: 'mechanics',
        control: 'tier',
        category: 'All',
        tier: 'developer-primary',
        status: 'all',
        has_search: false,
        result_count: 10,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('knowledge_base_filtered', {
        tab: 'roles',
        control: 'position_group',
        phase: 'IP',
        position_group: 'Central Midfielder',
        has_search: true,
        result_count: 6,
      }),
      {
        tab: 'roles',
        control: 'position_group',
        phase: 'IP',
        position_group: 'Central Midfielder',
        has_search: true,
        result_count: 6,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('knowledge_base_replacement_jumped', {
        category: 'Tactical Effectiveness',
        entryTitle: 'Old Role',
      }),
      { category: 'Tactical Effectiveness' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('personal_playbook_activated', {
        source: 'custom',
        custom_count: 2,
        playbookName: '4-3-3 High Press',
      }),
      { source: 'custom', custom_count: 2 },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('personal_playbook_editor_opened', {
        mode: 'template',
        custom_count: 1,
        notes: 'secret notes',
      }),
      { mode: 'template', custom_count: 1 },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('personal_playbook_saved', {
        is_update: false,
        rule_count: 4,
        custom_count: 3,
        title: 'Custom Playbook',
      }),
      { is_update: false, rule_count: 4, custom_count: 3 },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('personal_playbook_deleted', {
        was_active: true,
        remaining_count: 1,
        playbookId: 'pb-123',
      }),
      { was_active: true, remaining_count: 1 },
    );

    // Part 3: Market exploration & formation presets
    assert.deepEqual(
      sanitizeAnalyticsProperties('shortlist_market_lens_changed', {
        lens: 'expiring',
        source: 'empty_state_cta',
        result_count: 14,
        listName: 'My Custom List',
      }),
      { lens: 'expiring', source: 'empty_state_cta', result_count: 14 },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('staff_hire_targets_filtered', {
        control: 'min_stars',
        availability: 'free_agent',
        role_filter: 'coaching',
        unit_filter: 'att_tac',
        min_stars: '3.5',
        affinity: 'coach',
        has_search: false,
        result_count: 8,
        staffName: 'Pep Lijnders',
      }),
      {
        control: 'min_stars',
        availability: 'free_agent',
        role_filter: 'coaching',
        unit_filter: 'att_tac',
        min_stars: '3.5',
        affinity: 'coach',
        has_search: false,
        result_count: 8,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('job_market_filtered', {
        control: 'sort',
        filter: 'Step-Up',
        sort_by: 'reputation',
        has_search: false,
        result_count: 6,
        clubName: 'Real Madrid',
      }),
      {
        control: 'sort',
        filter: 'Step-Up',
        sort_by: 'reputation',
        has_search: false,
        result_count: 6,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('job_market_vacancy_selected', {
        realism_tier: 'Realistic',
        surface: 'desktop_row',
        is_step_up: true,
        clubName: 'Chelsea',
      }),
      { realism_tier: 'Realistic', surface: 'desktop_row', is_step_up: true },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_formation_preset_changed', {
        shape: '4-2-3-1 DM AM Wide',
        has_saved_slots: true,
        playerName: 'Martin Odegaard',
      }),
      { shape: '4-2-3-1 DM AM Wide', has_saved_slots: true },
    );

    // Opt-out compliance
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_batch2_optout_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('player_detail_tab_changed', { tab: 'positions' });
    assert.equal(captured.length, 1);

    setUsageSignalsEnabled(false);
    captureEvent('tactics_formation_preset_changed', {
      shape: '4-3-3 DM Wide',
      has_saved_slots: false,
    });
    captureEvent('personal_playbook_saved', {
      is_update: true,
      rule_count: 2,
      custom_count: 1,
    });
    assert.equal(captured.length, 1, 'Opt-out must suppress all Batch 2 events');
  });

  test('classifyClientErrorKind buckets chunk failures, React boundary errors, and runtime errors without leaking raw text', () => {
    assert.equal(
      classifyClientErrorKind(
        new TypeError(
          'Failed to fetch dynamically imported module: https://hub.example.com/assets/lazy-analyst-panels-DH4MLNep.js',
        ),
        { fromErrorBoundary: true },
      ),
      'chunk_load_error',
    );
    const chunkErr = new Error('Loading chunk 42 failed');
    chunkErr.name = 'ChunkLoadError';
    assert.equal(classifyClientErrorKind(chunkErr), 'chunk_load_error');
    assert.equal(
      classifyClientErrorKind(new Error('Importing a module script failed.')),
      'chunk_load_error',
    );
    assert.equal(
      classifyClientErrorKind('error loading dynamically imported module'),
      'chunk_load_error',
    );
    assert.equal(
      classifyClientErrorKind(new Error('Unable to preload CSS for /assets/index.css')),
      'chunk_load_error',
    );
    assert.equal(
      classifyClientErrorKind(new Error('Minified React error #520'), { fromErrorBoundary: true }),
      'react_render_error',
    );
    assert.equal(classifyClientErrorKind(new Error('Minified React error #520')), 'runtime_error');
    assert.equal(classifyClientErrorKind(null), 'runtime_error');
    assert.equal(classifyClientErrorKind(42, { fromErrorBoundary: true }), 'react_render_error');
  });

  test('telemetryCatalog allowlists client_crash_boundary_hit and client_runtime_error_captured with strict enum validation', () => {
    assert.equal(isAllowListedAnalyticsEvent('client_crash_boundary_hit'), true);
    assert.equal(isAllowListedAnalyticsEvent('client_runtime_error_captured'), true);

    assert.deepEqual(
      sanitizeAnalyticsProperties('client_crash_boundary_hit', {
        error_kind: 'chunk_load_error',
        boundary_mode: 'inline',
        section: 'hub',
        message: 'raw error text must be stripped',
        stack: 'Error: boom at app.js:1:1',
        filename: 'lazy-analyst-panels.js',
      }),
      {
        error_kind: 'chunk_load_error',
        boundary_mode: 'inline',
        section: 'hub',
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('client_crash_boundary_hit', {
        error_kind: 'raw_unlisted_kind',
        boundary_mode: 'invalid_mode',
        section: 'unknown_section',
      }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('client_runtime_error_captured', {
        error_kind: 'runtime_error',
        source: 'unhandled_rejection',
        section: 'squad',
        componentStack: 'at SecretComponent',
        url: 'https://hub.example.com/?share=secret',
      }),
      {
        error_kind: 'runtime_error',
        source: 'unhandled_rejection',
        section: 'squad',
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('client_runtime_error_captured', {
        error_kind: 'bad_kind',
        source: 'window.error',
      }),
      undefined,
    );
  });

  test('telemetryCatalog allowlists Squad List and Charts events with strict privacy sanitization and opt-out compliance', async () => {
    const newEvents = [
      'squad_list_controls_changed',
      'squad_list_filtered',
      'squad_list_columns_changed',
      'squad_scatter_interacted',
      'squad_planner_interacted',
      'player_chart_inspected',
    ] as const;

    for (const eventName of newEvents) {
      assert.equal(
        isAllowListedAnalyticsEvent(eventName),
        true,
        `Expected ${eventName} allowlisted`,
      );
      assert.ok(ANALYTICS_EVENT_CATALOG[eventName], `Expected catalog entry for ${eventName}`);
    }

    // squad_list_controls_changed: strips PII and custom UNIT:* strings
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_list_controls_changed', {
        control: 'unit',
        preset: 'stats',
        unit_bucket: 'custom_unit',
        display_mode: 'cards',
        sort_category: 'stats',
        direction: 'desc',
        has_search: true,
        active_filter_count: 2,
        result_count: 14,
        expanded: true,
        search: 'Bukayo Saka',
        playerName: 'Bukayo Saka',
        clubName: 'Arsenal FC',
      }),
      {
        control: 'unit',
        preset: 'stats',
        unit_bucket: 'custom_unit',
        display_mode: 'cards',
        sort_category: 'stats',
        direction: 'desc',
        has_search: true,
        active_filter_count: 2,
        result_count: 14,
        expanded: true,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_list_controls_changed', {
        control: 'unit',
        unit_bucket: 'UNIT:U21',
      }),
      { control: 'unit' },
    );

    // squad_list_filtered: allows bounded integers & booleans, rejects invalid enums and negative ints
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_list_filtered', {
        control: 'expiry_year',
        position_group: 'MID',
        status_filter: 'Starter',
        availability: 'AVAILABLE',
        has_expiry_year: true,
        has_numeric_range: true,
        has_role_filter: false,
        attribute_rule_count: 2,
        active_filter_count: 3,
        result_count: 14,
        expiryYear: '2028',
        rawMinAge: '19',
        playerName: 'Declan Rice',
      }),
      {
        control: 'expiry_year',
        position_group: 'MID',
        status_filter: 'Starter',
        availability: 'AVAILABLE',
        has_expiry_year: true,
        has_numeric_range: true,
        has_role_filter: false,
        attribute_rule_count: 2,
        active_filter_count: 3,
        result_count: 14,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_list_filtered', {
        control: 'invalid_kind',
        active_filter_count: -1,
        result_count: -5,
        attribute_rule_count: -2,
      }),
      undefined,
    );

    // squad_list_columns_changed: allowlisted action, preset, column_count, is_custom
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_list_columns_changed', {
        action: 'column_added',
        preset: 'attributes',
        column_count: 12,
        is_custom: true,
        columnLabel: 'xG/90',
      }),
      {
        action: 'column_added',
        preset: 'attributes',
        column_count: 12,
        is_custom: true,
      },
    );

    // squad_scatter_interacted: allowlisted controls and enums, strips player names
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_scatter_interacted', {
        control: 'point_selected',
        view_mode: 'chart',
        preset: 'attackOutput',
        position_group: 'MID',
        x_group: 'per90',
        y_group: 'profile',
        benchmark_mode: 'squad',
        overlay_enabled: true,
        target_kind: 'squad',
        result_count: 22,
        playerName: 'William Saliba',
      }),
      {
        control: 'point_selected',
        view_mode: 'chart',
        preset: 'attackOutput',
        position_group: 'MID',
        x_group: 'per90',
        y_group: 'profile',
        benchmark_mode: 'squad',
        overlay_enabled: true,
        target_kind: 'squad',
        result_count: 22,
      },
    );

    // squad_planner_interacted: control, scope, season_offset, slot_count
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_planner_interacted', {
        control: 'season',
        scope: 'xi',
        season_offset: 2,
        slot_count: 11,
        clubName: 'Arsenal FC',
      }),
      {
        control: 'season',
        scope: 'xi',
        season_offset: 2,
        slot_count: 11,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_planner_interacted', {
        control: 'season',
        season_offset: -1,
      }),
      { control: 'season' },
    );

    // player_chart_inspected: chart_kind, action, slice_category, has_compare, strips raw attribute values/names
    assert.deepEqual(
      sanitizeAnalyticsProperties('player_chart_inspected', {
        chart_kind: 'attribute_radar',
        action: 'pin',
        slice_category: 'technical',
        has_compare: true,
        attributeValue: 18,
        playerName: 'Martin Odegaard',
      }),
      {
        chart_kind: 'attribute_radar',
        action: 'pin',
        slice_category: 'technical',
        has_compare: true,
      },
    );

    // Opt-out compliance
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_squad_charts_optout_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('squad_list_controls_changed', {
      control: 'preset',
      preset: 'overview',
      unit_bucket: 'all',
      display_mode: 'table',
      sort_category: 'core',
      direction: 'desc',
      has_search: false,
      active_filter_count: 0,
      result_count: 25,
    });
    assert.equal(captured.length, 1);

    setUsageSignalsEnabled(false);
    captureEvent('squad_list_filtered', {
      control: 'position',
      position_group: 'MID',
      status_filter: 'ALL',
      availability: 'ALL',
      has_expiry_year: false,
      has_numeric_range: false,
      has_role_filter: false,
      attribute_rule_count: 0,
      active_filter_count: 1,
      result_count: 8,
    });
    captureEvent('squad_list_columns_changed', {
      action: 'preset_reset',
      preset: 'overview',
      column_count: 8,
      is_custom: false,
    });
    captureEvent('squad_scatter_interacted', {
      control: 'preset',
      view_mode: 'chart',
      preset: 'attackOutput',
      position_group: 'ALL',
      x_group: 'per90',
      y_group: 'per90',
      benchmark_mode: 'squad',
      overlay_enabled: false,
      result_count: 22,
    });
    captureEvent('squad_planner_interacted', {
      control: 'scope',
      scope: 'all',
      season_offset: 0,
      slot_count: 11,
    });
    captureEvent('player_chart_inspected', {
      chart_kind: 'role_pizza',
      action: 'pin',
      has_compare: false,
    });
    assert.equal(captured.length, 1, 'Opt-out must suppress all Squad List & Charts events');
  });

  test('Play vs Instructions handoff, Staff audit links, and Job Market reset allowlist, sanitization, and opt-out', async () => {
    // 1. play_vs_instructions_handoff schema & sanitization
    assert.equal(isAllowListedAnalyticsEvent('play_vs_instructions_handoff'), true);
    assert.ok(ANALYTICS_EVENT_CATALOG.play_vs_instructions_handoff);
    for (const target of ['analyst', 'knowledge_base'] as const) {
      for (const status of [
        'aligned',
        'drifting',
        'mismatch',
        'insufficient_sample',
        'fast_sync',
      ] as const) {
        assert.deepEqual(
          sanitizeAnalyticsProperties('play_vs_instructions_handoff', {
            target,
            status,
            check_count: status === 'fast_sync' ? 0 : 4,
            tacticName: '4-3-3 Secret Press',
            prompt: 'Which instruction should I change for KVV Zelzate?',
            clubName: 'KVV Zelzate',
          }),
          {
            target,
            status,
            check_count: status === 'fast_sync' ? 0 : 4,
          },
        );
      }
    }
    assert.equal(
      sanitizeAnalyticsProperties('play_vs_instructions_handoff', {
        target: 'free_text',
        status: 'unknown',
        check_count: -1,
      }),
      undefined,
    );

    // 2. staff_audit_action_clicked schema & sanitization
    assert.equal(isAllowListedAnalyticsEvent('staff_audit_action_clicked'), true);
    assert.ok(ANALYTICS_EVENT_CATALOG.staff_audit_action_clicked);
    for (const surface of [
      'action_plan',
      'training_matrix',
      'org_chart',
      'directory_vacancies',
    ] as const) {
      for (const action of [
        'find_missing_role',
        'find_unit_upgrade',
        'open_job_market',
        'open_matrix',
      ] as const) {
        assert.deepEqual(
          sanitizeAnalyticsProperties('staff_audit_action_clicked', {
            surface,
            action,
            target_view: 'targets',
            staffName: 'Graham Bell',
            role: 'Assistant Manager',
            department: 'Coaching',
            clubName: 'FC Northbridge',
          }),
          {
            surface,
            action,
            target_view: 'targets',
          },
        );
      }
    }
    assert.equal(
      sanitizeAnalyticsProperties('staff_audit_action_clicked', {
        surface: 'unknown_surface',
        action: 'unknown_action',
        target_view: 'unknown_view',
      }),
      undefined,
    );

    // 3. job_market_filtered accepts control: 'reset' and strips club names
    assert.deepEqual(
      sanitizeAnalyticsProperties('job_market_filtered', {
        control: 'reset',
        filter: 'all',
        sort_by: 'balance',
        has_search: false,
        result_count: 12,
        clubName: 'Aston Villa',
        searchQuery: 'Premier League',
      }),
      {
        control: 'reset',
        filter: 'all',
        sort_by: 'balance',
        has_search: false,
        result_count: 12,
      },
    );

    // 4. Opt-out compliance
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_pvi_staff_optout_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('play_vs_instructions_handoff', {
      target: 'analyst',
      status: 'aligned',
      check_count: 4,
    });
    captureEvent('staff_audit_action_clicked', {
      surface: 'action_plan',
      action: 'find_missing_role',
      target_view: 'targets',
    });
    captureEvent('job_market_filtered', {
      control: 'reset',
      filter: 'all',
      sort_by: 'reputation',
      has_search: false,
      result_count: 3,
    });
    assert.equal(captured.length, 3);

    setUsageSignalsEnabled(false);
    captureEvent('full_sync_cta_clicked', { source: 'play_vs_instructions' });
    captureEvent('play_vs_instructions_handoff', {
      target: 'knowledge_base',
      status: 'fast_sync',
      check_count: 0,
    });
    captureEvent('staff_audit_action_clicked', {
      surface: 'org_chart',
      action: 'find_missing_role',
      target_view: 'targets',
    });
    captureEvent('job_market_filtered', {
      control: 'reset',
      filter: 'all',
      sort_by: 'balance',
      has_search: false,
      result_count: 3,
    });
    assert.equal(
      captured.length,
      3,
      'Opt-out must suppress Play vs Instructions, Staff audit, and Job Market reset events',
    );
  });

  test('Match Log & Calibration Lab telemetry catalog validates all 11 events, extended report exports, strips PII, and enforces opt-out', async () => {
    const newEvents: AnalyticsEventName[] = [
      'match_log_match_edited',
      'match_log_match_deleted',
      'match_log_match_restored',
      'match_log_debrief_toggled',
      'match_log_filtered',
      'calibration_tab_viewed',
      'calibration_rule_bound',
      'calibration_comparison_save_loaded',
      'calibration_diagnostic_copied',
      'calibration_dictionary_imported',
      'calibration_dictionary_mutated',
    ];
    for (const eventName of newEvents) {
      assert.equal(
        isAllowListedAnalyticsEvent(eventName),
        true,
        `Expected ${eventName} to be allow-listed`,
      );
    }

    // Extended report_exported / report_export_failed kinds and json format
    assert.deepEqual(
      sanitizeAnalyticsProperties('report_exported', {
        report_kind: 'calibration_dictionary',
        format: 'json',
        file_name: 'Kvv_Zelzate.fm',
      }),
      { report_kind: 'calibration_dictionary', format: 'json' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('report_export_failed', {
        report_kind: 'calibration_probe',
        format: 'json',
        stage: 'download',
        save_path: '/Users/manager/save.fm',
      }),
      { report_kind: 'calibration_probe', format: 'json', stage: 'download' },
    );

    // Match Log sanitization strips forbidden free-text fields and invalid enum/int values
    assert.deepEqual(
      sanitizeAnalyticsProperties('match_log_match_edited', {
        edited_result_or_score: true,
        edited_stats: false,
        edited_formation: true,
        edited_manager_note: true,
        opponent: 'Club Brugge',
        club_name: 'KVV Zelzate',
        score: '3 - 1',
        formation: '4-3-3 DM Wide',
        manager_note: 'Switched to mid block at 60m',
      }),
      {
        edited_result_or_score: true,
        edited_stats: false,
        edited_formation: true,
        edited_manager_note: true,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('match_log_match_deleted', {
        remaining_count: 14,
        opponent: 'Anderlecht',
      }),
      { remaining_count: 14 },
    );
    assert.equal(
      sanitizeAnalyticsProperties('match_log_match_restored', { match_count: -1 }),
      undefined,
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('match_log_debrief_toggled', {
        expanded: true,
        has_ai_debrief: false,
        opponent: 'Gent',
      }),
      { expanded: true, has_ai_debrief: false },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('match_log_filtered', {
        control: 'formation',
        surface: 'splits_panel',
        season_scope: 'historical',
        competition: 'league',
        venue: 'A',
        has_formation_filter: true,
        result_count: 6,
        season: '2025/26',
        formation: '3-4-2-1 Asymmetric',
        search: 'Brugge',
      }),
      {
        control: 'formation',
        surface: 'splits_panel',
        season_scope: 'historical',
        competition: 'league',
        venue: 'A',
        has_formation_filter: true,
        result_count: 6,
      },
    );

    // Calibration Lab sanitization strips filenames, hex, byte offsets, anchors, role names
    assert.deepEqual(
      sanitizeAnalyticsProperties('calibration_tab_viewed', {
        tab: 'governance',
        has_decoded_save: true,
        save_name: 'Kvv Zelzate.fm',
      }),
      { tab: 'governance', has_decoded_save: true },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('calibration_rule_bound', {
        kind: 'governance_offset',
        provenance: 'diff_calibrated',
        role_name: 'Channel Forward',
        anchor_label: 'board_header',
        raw_hex: '0x1a2b',
      }),
      { kind: 'governance_offset', provenance: 'diff_calibrated' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('calibration_comparison_save_loaded', {
        tactic_count: 3,
        has_forensics: true,
        file_name: 'compare_save.fm',
      }),
      { tactic_count: 3, has_forensics: true },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('calibration_diagnostic_copied', {
        kind: 'agent_handoff',
        succeeded: true,
        club_name: 'Arsenal',
      }),
      { kind: 'agent_handoff', succeeded: true },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('calibration_dictionary_imported', {
        outcome: 'merged',
        new_rule_count: 4,
        conflict_count: 1,
        overwrite_conflicts: true,
        file_name: 'dict.json',
      }),
      {
        outcome: 'merged',
        new_rule_count: 4,
        conflict_count: 1,
        overwrite_conflicts: true,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('calibration_dictionary_mutated', {
        action: 'rule_deleted',
        rule_kind: 'team_instruction',
        remaining_count: 2,
        rule_key: 'ti_4_2',
      }),
      {
        action: 'rule_deleted',
        rule_kind: 'team_instruction',
        remaining_count: 2,
      },
    );

    // Opt-out compliance
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_matchlog_calib_optout_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('match_log_match_edited', {
      edited_result_or_score: true,
      edited_stats: false,
      edited_formation: false,
      edited_manager_note: false,
    });
    captureEvent('calibration_tab_viewed', { tab: 'diff', has_decoded_save: true });
    assert.equal(captured.length, 2);

    setUsageSignalsEnabled(false);
    captureEvent('match_log_match_deleted', { remaining_count: 1 });
    captureEvent('match_log_match_restored', { match_count: 2 });
    captureEvent('match_log_debrief_toggled', { expanded: true, has_ai_debrief: false });
    captureEvent('match_log_filtered', {
      control: 'reset',
      surface: 'empty_state_reset',
      season_scope: 'current',
      competition: 'all',
      venue: 'all',
      has_formation_filter: false,
      result_count: 2,
    });
    captureEvent('calibration_rule_bound', { kind: 'role', provenance: 'user_confirmed' });
    captureEvent('calibration_comparison_save_loaded', { tactic_count: 1, has_forensics: true });
    captureEvent('calibration_diagnostic_copied', { kind: 'patch_report', succeeded: true });
    captureEvent('calibration_dictionary_imported', { outcome: 'read_error' });
    captureEvent('calibration_dictionary_mutated', { action: 'reset', remaining_count: 0 });
    assert.equal(
      captured.length,
      2,
      'Opt-out must suppress all Match Log and Calibration Lab telemetry events',
    );
  });

  test('R939: client_crash_recovery_action and inline_error_banner_action enforce strict enum-only schemas and opt-out', async () => {
    assert.equal(isAllowListedAnalyticsEvent('client_crash_recovery_action'), true);
    assert.equal(isAllowListedAnalyticsEvent('inline_error_banner_action'), true);

    assert.deepEqual(
      sanitizeAnalyticsProperties('client_crash_recovery_action', {
        action: 'copy_report',
        boundary_mode: 'inline',
        is_demo_mode: false,
        copy_succeeded: true,
        section: 'squad',
        errorMessage: 'TypeError: secret.fm failed',
        clubName: 'Secret FC',
      }),
      {
        action: 'copy_report',
        boundary_mode: 'inline',
        is_demo_mode: false,
        copy_succeeded: true,
        section: 'squad',
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('client_crash_recovery_action', {
        action: 'not_a_real_action',
        boundary_mode: 'modal',
        is_demo_mode: 'yes',
        copy_succeeded: 'no',
        section: 'bogus_section',
      }),
      undefined,
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('inline_error_banner_action', {
        action: 'toggle_details',
        surface: 'onboarding_import',
        has_technical_details: true,
        expanded: true,
        section: 'hub',
        stack: 'at App.tsx:12',
        fileName: 'career.fm',
      }),
      {
        action: 'toggle_details',
        surface: 'onboarding_import',
        has_technical_details: true,
        expanded: true,
        section: 'hub',
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('inline_error_banner_action', {
        action: 'invalid_action',
        surface: 'unknown_panel',
        has_technical_details: 'true',
        expanded: 'false',
      }),
      undefined,
    );

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r939_recovery_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('client_crash_recovery_action', {
      action: 'reset_cache_confirmed',
      boundary_mode: 'inline',
      is_demo_mode: false,
      section: 'hub',
    });
    captureEvent('inline_error_banner_action', {
      action: 'retry',
      surface: 'match_debrief',
      has_technical_details: false,
      section: 'matches',
    });
    assert.equal(captured.length, 2);

    setUsageSignalsEnabled(false, storage);
    captureEvent('client_crash_recovery_action', {
      action: 'reload_view',
      boundary_mode: 'overlay',
      is_demo_mode: false,
    });
    captureEvent('inline_error_banner_action', {
      action: 'dismiss',
      surface: 'other',
      has_technical_details: false,
    });
    assert.equal(captured.length, 2, 'Opt-out must suppress recovery telemetry events');
  });

  test('R940: allow-lists and sanitizes analyst_handoff_clicked, squad_medical_scope_changed, and squad_medical_player_selected without PII', async () => {
    assert.equal(isAllowListedAnalyticsEvent('analyst_handoff_clicked'), true);
    assert.equal(isAllowListedAnalyticsEvent('squad_medical_scope_changed'), true);
    assert.equal(isAllowListedAnalyticsEvent('squad_medical_player_selected'), true);

    const surfaces = [
      'next_match_briefing',
      'club_governance',
      'season_recap',
      'loan_strategy',
      'loan_watch',
      'job_market_overview',
      'job_market_vacancy',
    ] as const;

    for (const surface of surfaces) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('analyst_handoff_clicked', {
          surface,
          prompt: 'Build a match plan vs Secret FC',
          clubName: 'Secret FC',
          playerName: 'Bukayo Saka',
          vacancyTitle: 'Manager at Aston Villa',
        }),
        { surface },
      );
    }

    assert.equal(
      sanitizeAnalyticsProperties('analyst_handoff_clicked', {
        surface: 'unknown_surface',
        prompt: 'secret',
      }),
      undefined,
    );

    for (const scope of ['first_team', 'full_pool'] as const) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('squad_medical_scope_changed', {
          scope,
          is_partial_save: true,
          playerName: 'Bukayo Saka',
          clubName: 'Arsenal',
        }),
        { scope, is_partial_save: true },
      );
    }

    assert.equal(
      sanitizeAnalyticsProperties('squad_medical_scope_changed', {
        scope: 'u18_only',
        is_partial_save: 'yes',
      }),
      undefined,
    );

    const cards = [
      'active_injuries',
      'active_suspensions',
      'injury_prone_starters',
      'low_condition',
      'low_sharpness',
    ] as const;

    for (const card of cards) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('squad_medical_player_selected', {
          card,
          scope: 'first_team',
          playerName: 'Bukayo Saka',
          playerUid: 101,
          injuryType: 'Hamstring Strain',
        }),
        { card, scope: 'first_team' },
      );
    }

    assert.equal(
      sanitizeAnalyticsProperties('squad_medical_player_selected', {
        card: 'unknown_card',
        scope: 'invalid_scope',
      }),
      undefined,
    );

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r940_catalog_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('analyst_handoff_clicked', { surface: 'next_match_briefing' });
    captureEvent('squad_medical_scope_changed', { scope: 'full_pool', is_partial_save: false });
    captureEvent('squad_medical_player_selected', {
      card: 'active_injuries',
      scope: 'full_pool',
    });
    assert.equal(captured.length, 3);

    setUsageSignalsEnabled(false, storage);
    captureEvent('analyst_handoff_clicked', { surface: 'club_governance' });
    captureEvent('squad_medical_scope_changed', { scope: 'first_team', is_partial_save: true });
    captureEvent('squad_medical_player_selected', {
      card: 'low_sharpness',
      scope: 'first_team',
    });
    assert.equal(captured.length, 3, 'Opt-out must suppress R940 telemetry events');
  });

  test('R941: registers season_recap_turning_points_interacted and league_match_evidence_interacted with strict allowlists, PII stripping, and opt-out gating', async () => {
    assert.equal(isAllowListedAnalyticsEvent('season_recap_turning_points_interacted'), true);
    assert.equal(isAllowListedAnalyticsEvent('league_match_evidence_interacted'), true);

    for (const action of ['outcome_flipped', 'outcome_reverted'] as const) {
      assert.deepEqual(
        sanitizeAnalyticsProperties('season_recap_turning_points_interacted', {
          action,
          active_flip_count: 2,
          match_rank: 1,
          zone_changed: true,
          clubName: 'FC Tactical',
          opponentName: 'Arsenal',
          scoreline: '0-2',
          fixtureId: 'fx-101',
        }),
        {
          action,
          active_flip_count: 2,
          match_rank: 1,
          zone_changed: true,
        },
      );
    }

    assert.deepEqual(
      sanitizeAnalyticsProperties('season_recap_turning_points_interacted', {
        action: 'flips_reset',
        active_flip_count: 0,
        zone_changed: false,
        opponentName: 'Arsenal',
      }),
      {
        action: 'flips_reset',
        active_flip_count: 0,
        zone_changed: false,
      },
    );

    assert.equal(
      sanitizeAnalyticsProperties('season_recap_turning_points_interacted', {
        action: 'invalid_action',
        active_flip_count: -1,
        match_rank: 'first',
        zone_changed: 'yes',
      }),
      undefined,
    );

    const actions = ['opened', 'switched', 'filtered', 'closed'] as const;
    const filters = ['all', 'won', 'drawn', 'lost', 'goalsFor', 'goalsAgainst'] as const;
    const roles = ['managed', 'next_opponent', 'other'] as const;
    const sources = ['stat_cell', 'tray_pill', 'close_button', 'escape_key'] as const;

    for (let i = 0; i < filters.length; i += 1) {
      const action = actions[i % actions.length];
      const filter = filters[i];
      const clubRole = roles[i % roles.length];
      const source = sources[i % sources.length];
      assert.deepEqual(
        sanitizeAnalyticsProperties('league_match_evidence_interacted', {
          action,
          filter,
          club_role: clubRole,
          source,
          clubName: 'Kingsport United',
          clubUid: 102,
          opponentName: 'Albion Rovers',
          scoreline: '2-1',
        }),
        {
          action,
          filter,
          club_role: clubRole,
          source,
        },
      );
    }

    assert.equal(
      sanitizeAnalyticsProperties('league_match_evidence_interacted', {
        action: 'auto_reset',
        filter: 'xg',
        club_role: 'rival',
        source: 'view_mode',
      }),
      undefined,
    );

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r941_catalog_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('season_recap_turning_points_interacted', {
      action: 'outcome_flipped',
      active_flip_count: 1,
      match_rank: 1,
      zone_changed: true,
    });
    captureEvent('league_match_evidence_interacted', {
      action: 'opened',
      filter: 'goalsAgainst',
      club_role: 'next_opponent',
      source: 'stat_cell',
    });
    assert.equal(captured.length, 2);

    setUsageSignalsEnabled(false, storage);
    captureEvent('season_recap_turning_points_interacted', {
      action: 'flips_reset',
      active_flip_count: 0,
      zone_changed: false,
    });
    captureEvent('league_match_evidence_interacted', {
      action: 'closed',
      filter: 'goalsAgainst',
      club_role: 'next_opponent',
      source: 'close_button',
    });
    assert.equal(captured.length, 2, 'Opt-out must suppress R941 telemetry events');
  });

  test('R942: transfer decisions, rival scouting, and tactics sandbox/preset/cover-sheet/export events are allow-listed and strip sensitive fields', async () => {
    const r942Events = [
      'transfer_decision_queue_toggled',
      'transfer_decision_action_clicked',
      'positional_depth_item_clicked',
      'rival_squad_filtered',
      'rival_squad_action_clicked',
      'tactics_sandbox_toggled',
      'tactics_sandbox_draft_committed',
      'tactics_sandbox_draft_discarded',
      'tactics_preset_renamed',
      'tactics_preset_duplicated',
      'tactics_cover_sheet_opened',
      'tactics_cover_sheet_action',
      'tactics_export_opened',
    ] as const;

    for (const eventName of r942Events) {
      assert.equal(
        isAllowListedAnalyticsEvent(eventName),
        true,
        `Expected ${eventName} allowlisted`,
      );
    }

    assert.deepEqual(
      sanitizeAnalyticsProperties('transfer_decision_queue_toggled', {
        queue: 'sell_high',
        expanded: true,
        item_count: 4,
        clubName: 'KVV Zelzate',
        playerName: 'Joris Peeters',
      }),
      { queue: 'sell_high', expanded: true, item_count: 4 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('transfer_decision_action_clicked', {
        queue: 'sell_high',
        action: 'filter_multi',
        has_multi_save_history: true,
        visible_count: 2,
        wagePw: 12000,
      }),
      {
        queue: 'sell_high',
        action: 'filter_multi',
        has_multi_save_history: true,
        visible_count: 2,
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('positional_depth_item_clicked', {
        item_kind: 'shortlist_target',
        need_status: 'need_signing',
        is_actionable: true,
        playerName: 'Kieran Dewsbury',
      }),
      { item_kind: 'shortlist_target', need_status: 'need_signing', is_actionable: true },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('rival_squad_filtered', {
        control: 'search',
        position_group: 'FWD',
        has_search: true,
        result_count: 1,
        searchQuery: 'Niels Vermeer',
        clubName: 'KSC Lokeren',
      }),
      { control: 'search', position_group: 'FWD', has_search: true, result_count: 1 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('rival_squad_action_clicked', {
        action: 'open_relegated_raids',
        is_next_opponent: true,
        relegated_clubs_count: 3,
        opponentName: 'KSC Lokeren',
      }),
      { action: 'open_relegated_raids', is_next_opponent: true, relegated_clubs_count: 3 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_sandbox_toggled', {
        enabled: true,
        draft_edit_count: 0,
        presetName: 'Secret Away Plan',
      }),
      { enabled: true, draft_edit_count: 0 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_sandbox_draft_committed', {
        edit_count: 3,
        clubName: 'KVV Zelzate',
      }),
      { edit_count: 3 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_sandbox_draft_discarded', {
        source: 'exit_confirm',
        edit_count: 2,
      }),
      { source: 'exit_confirm', edit_count: 2 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_preset_renamed', {
        preset_count: 2,
        is_sandbox_mode: false,
        presetName: 'High Press vs Brugge',
      }),
      { preset_count: 2, is_sandbox_mode: false },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_preset_duplicated', {
        preset_count: 2,
        is_sandbox_mode: true,
        presetName: 'High Press Copy',
      }),
      { preset_count: 2, is_sandbox_mode: true },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_cover_sheet_opened', {
        has_starter: true,
        cover_candidate_count: 3,
        is_read_only: false,
        slotLabel: 'ST',
      }),
      { has_starter: true, cover_candidate_count: 3, is_read_only: false },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_cover_sheet_action', {
        action: 'open_full_shortlist',
        shortlist_candidate_count: 2,
        playerName: 'Sam Peeters',
      }),
      { action: 'open_full_shortlist', shortlist_candidate_count: 2 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('tactics_export_opened', {
        surface: 'war_room_header',
        tacticName: 'Zelzate High Press',
      }),
      { surface: 'war_room_header' },
    );

    // Invalid enum values and negative integers are rejected
    assert.equal(
      sanitizeAnalyticsProperties('rival_squad_filtered', {
        control: 'invalid',
        position_group: 'WB',
        has_search: 'yes',
        result_count: -1,
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('tactics_export_opened', {
        surface: 'share_modal',
      }),
      undefined,
    );

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r942_catalog_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('transfer_decision_queue_toggled', {
      queue: 'gaps',
      expanded: true,
      item_count: 2,
    });
    captureEvent('tactics_export_opened', { surface: 'pitch_builder' });
    assert.equal(captured.length, 2);

    setUsageSignalsEnabled(false, storage);
    captureEvent('rival_squad_action_clicked', {
      action: 'inspect_player',
      is_next_opponent: false,
    });
    captureEvent('tactics_sandbox_toggled', { enabled: true, draft_edit_count: 0 });
    assert.equal(captured.length, 2, 'Opt-out must suppress R942 telemetry events');
  });

  test('R981: visual charts, detail modals, and Match Log drawer/xG events enforce strict allowlists, strip PII, and honor opt-out', async () => {
    setUsageSignalsEnabled(true, storage);

    // Solution 1: Visual charts
    assert.deepEqual(
      sanitizeAnalyticsProperties('player_chart_inspected', {
        chart_kind: 'output_percentile_pizza',
        action: 'baseline_switched',
        baseline: 'position_group',
        output_domain: 'attacking',
        playerName: 'Bukayo Saka',
        sliceLabel: 'Goals/90',
      }),
      {
        chart_kind: 'output_percentile_pizza',
        action: 'baseline_switched',
        baseline: 'position_group',
        output_domain: 'attacking',
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('league_trajectory_chart_interacted', {
        mode: 'position',
        action: 'pin',
        input_method: 'chart_click',
        opponent: 'Ajax',
        matchday: 14,
      }),
      {
        mode: 'position',
        action: 'pin',
        input_method: 'chart_click',
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('league_trajectory_chart_interacted', {
        mode: 'elo',
        action: 'mode_switched',
        input_method: 'button',
      }),
      {
        mode: 'elo',
        action: 'mode_switched',
        input_method: 'button',
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('season_recap_chart_interacted', {
        chart_kind: 'manager_fingerprint',
        action: 'pin',
        input_method: 'axis_button',
        axis_id: 'youth_recruitment',
        opponent: 'Club Brugge',
        score: '2-0',
      }),
      {
        chart_kind: 'manager_fingerprint',
        action: 'pin',
        input_method: 'axis_button',
        axis_id: 'youth_recruitment',
      },
    );

    // Solution 2: Detail modals
    assert.deepEqual(
      sanitizeAnalyticsProperties('entity_detail_modal_opened', {
        entity_kind: 'scout_target',
        has_switcher: true,
        is_managed_club: false,
        has_verified_quote: true,
        is_tracked: true,
        player_name: 'Sam Peeters',
        staff_name: 'Janssen',
        entity_id: 'p-123',
        club_name: 'KVV Zelzate',
      }),
      {
        entity_kind: 'scout_target',
        has_switcher: true,
        is_managed_club: false,
        has_verified_quote: true,
        is_tracked: true,
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('detail_entity_switched', {
        entity_kind: 'player',
        method: 'picker',
        has_search: true,
        compact: false,
        query: 'Saka',
        entity_id: 'p-99',
      }),
      {
        entity_kind: 'player',
        method: 'picker',
        has_search: true,
        compact: false,
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('player_detail_role_fit_changed', {
        phase: 'in_possession',
        has_custom_weight: true,
        role_name: 'Advanced Playmaker',
      }),
      {
        phase: 'in_possession',
        has_custom_weight: true,
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('player_detail_attr_filter_changed', {
        group: 'mental',
        playerName: 'Hidden',
      }),
      { group: 'mental' },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('player_detail_compare_changed', {
        mode: 'teammate',
        candidate_count: 6,
        comparison_player_id: 'p-42',
      }),
      { mode: 'teammate', candidate_count: 6 },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('player_detail_shortlist_upgrade_opened', {
        upgrade_count: 3,
        has_multiple_upgrades: true,
        player_name: 'Hidden',
      }),
      { upgrade_count: 3, has_multiple_upgrades: true },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('player_detail_quick_action_clicked', {
        action: 'find_similar',
        surface: 'mobile_strip',
        player_id: 'p-1',
      }),
      { action: 'find_similar', surface: 'mobile_strip' },
    );

    // Solution 3: Match Log drawers, xg_chart surface, and xG momentum chart
    assert.deepEqual(
      sanitizeAnalyticsProperties('match_log_filtered', {
        control: 'competition',
        surface: 'xg_chart',
        season_scope: 'current',
        competition: 'league',
        venue: 'all',
        has_formation_filter: false,
        opponent: 'Gent',
      }),
      {
        control: 'competition',
        surface: 'xg_chart',
        season_scope: 'current',
        competition: 'league',
        venue: 'all',
        has_formation_filter: false,
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('match_log_drawer_toggled', {
        drawer: 'run_in',
        surface: 'desktop_bar',
        expanded: true,
        item_count: 5,
        club_name: 'KVV Zelzate',
        opponent: 'Anderlecht',
      }),
      {
        drawer: 'run_in',
        surface: 'desktop_bar',
        expanded: true,
        item_count: 5,
      },
    );

    assert.deepEqual(
      sanitizeAnalyticsProperties('match_xg_momentum_interacted', {
        control: 'pagination',
        view_mode: 'list',
        season_scope: 'all',
        competition: 'competitive',
        pagination_action: 'show_more',
        match_count: 42,
        opponent: 'Genk',
        score: '3-1',
        date: '2027-02-14',
      }),
      {
        control: 'pagination',
        view_mode: 'list',
        season_scope: 'all',
        competition: 'competitive',
        pagination_action: 'show_more',
        match_count: 42,
      },
    );

    // Reject invalid enums & negative integers
    assert.equal(
      sanitizeAnalyticsProperties('league_trajectory_chart_interacted', {
        mode: 'invalid',
        action: 'hover',
        input_method: 'mouse',
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('entity_detail_modal_opened', {
        entity_kind: 'club',
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('match_log_drawer_toggled', {
        drawer: 'unknown',
        surface: 'sidebar',
        item_count: -1,
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('match_xg_momentum_interacted', {
        control: 'hover',
        pagination_action: 'reset',
        match_count: -5,
      }),
      undefined,
    );

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r981_catalog_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('league_trajectory_chart_interacted', {
      mode: 'points',
      action: 'pin',
      input_method: 'chart_click',
    });
    captureEvent('entity_detail_modal_opened', {
      entity_kind: 'player',
      viewport_class: 'desktop',
      has_switcher: true,
    });
    captureEvent('match_log_drawer_toggled', {
      drawer: 'analytics',
      surface: 'desktop_bar',
      expanded: true,
      item_count: 10,
    });
    assert.equal(captured.length, 3);

    setUsageSignalsEnabled(false, storage);
    captureEvent('season_recap_chart_interacted', {
      chart_kind: 'goal_margins',
      action: 'select',
      input_method: 'chart_click',
    });
    captureEvent('match_xg_momentum_interacted', {
      control: 'point_selected',
      view_mode: 'chart',
      season_scope: 'current',
      competition: 'competitive',
      match_count: 12,
    });
    assert.equal(captured.length, 3, 'Opt-out must suppress R981 telemetry events');
  });

  test('R982: recruitment sub-views, shortlist controls, bulk selection, Command Palette, and Mobile More events enforce strict allowlists, strip PII, and honor opt-out', async () => {
    const r982Events = [
      'command_palette_dismissed',
      'command_palette_zero_results',
      'mobile_more_item_selected',
      'mobile_more_dismissed',
      'squad_advice_filtered',
      'squad_advice_action_clicked',
      'contract_expiry_filtered',
      'contract_expiry_action_clicked',
      'relegated_raids_action_clicked',
      'shortlist_controls_changed',
      'shortlist_near_miss_action',
      'bulk_selection_action',
    ] as const;

    for (const event of r982Events) {
      assert.equal(
        isAllowListedAnalyticsEvent(event),
        true,
        `Expected ${event} to be allow-listed`,
      );
    }

    assert.deepEqual(
      sanitizeAnalyticsProperties('analyst_handoff_clicked', {
        surface: 'shortlist_compare',
        prompt: 'Compare John Doe vs Jane Roe',
      }),
      { surface: 'shortlist_compare' },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('command_palette_item_selected', {
        category: 'navigation',
        input_method: 'keyboard',
        used_search: true,
        result_index: 0,
        destination_override: 'conquest_dex',
        query: 'conquest club brugge',
      }),
      {
        category: 'navigation',
        input_method: 'keyboard',
        used_search: true,
        result_index: 0,
        destination_override: 'conquest_dex',
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('command_palette_dismissed', {
        dismiss_method: 'escape',
        used_search: true,
        query_length_bucket: 'medium',
        had_zero_results: true,
        raw_query: 'secret player',
      }),
      {
        dismiss_method: 'escape',
        used_search: true,
        query_length_bucket: 'medium',
        had_zero_results: true,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('command_palette_zero_results', {
        query_length_bucket: 'long',
        has_loaded_save: true,
        query: 'nonexistent striker name',
      }),
      {
        query_length_bucket: 'long',
        has_loaded_save: true,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('mobile_more_item_selected', {
        item_group: 'privacy',
        item_id: 'usage_signals',
        is_active_section: false,
        clubName: 'KVV Zelzate',
      }),
      {
        item_group: 'privacy',
        item_id: 'usage_signals',
        is_active_section: false,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('mobile_more_dismissed', {
        dismiss_method: 'backdrop',
        had_interaction: true,
        sectionName: 'Secret',
      }),
      {
        dismiss_method: 'backdrop',
        had_interaction: true,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_advice_filtered', {
        control: 'verdict',
        verdict: 'replace_before_selling',
        sort_key: 'wage',
        direction: 'desc',
        has_search: true,
        result_count: 4,
        playerName: 'Jens Peeters',
      }),
      {
        control: 'verdict',
        verdict: 'replace_before_selling',
        sort_key: 'wage',
        direction: 'desc',
        has_search: true,
        result_count: 4,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('squad_advice_action_clicked', {
        action: 'compare_vs_starter',
        verdict: 'sell_list',
        has_shortlist_upgrade: true,
        targetName: 'Secret Target',
      }),
      {
        action: 'compare_vs_starter',
        verdict: 'sell_list',
        has_shortlist_upgrade: true,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('contract_expiry_filtered', {
        control: 'kind',
        kind_filter: 'staff',
        sort_key: 'expiry',
        direction: 'asc',
        has_search: false,
        expanded: true,
        result_count: 11,
        query: 'smith',
      }),
      {
        control: 'kind',
        kind_filter: 'staff',
        sort_key: 'expiry',
        direction: 'asc',
        has_search: false,
        expanded: true,
        result_count: 11,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('contract_expiry_action_clicked', {
        action: 'find_similar',
        urgency: 'critical',
        playerName: 'Secret Player',
      }),
      {
        action: 'find_similar',
        urgency: 'critical',
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('relegated_raids_action_clicked', {
        action: 'toggle_club_expand',
        tracked: true,
        expanded: true,
        target_count: 8,
        clubName: 'Relegated FC',
      }),
      {
        action: 'toggle_club_expand',
        tracked: true,
        expanded: true,
        target_count: 8,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('shortlist_controls_changed', {
        control: 'tier_chip',
        list_scope: 'in_game',
        sort_key: 'upgrade',
        direction: 'desc',
        tier_filter: 'ACTIONABLE',
        has_search: true,
        shortlistName: 'Summer Strikers',
      }),
      {
        control: 'tier_chip',
        list_scope: 'in_game',
        sort_key: 'upgrade',
        direction: 'desc',
        tier_filter: 'ACTIONABLE',
        has_search: true,
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('shortlist_near_miss_action', {
        action: 'relax_filter',
        relax_kind: 'clear_range',
        playerName: 'Near Miss Player',
      }),
      {
        action: 'relax_filter',
        relax_kind: 'clear_range',
      },
    );
    assert.deepEqual(
      sanitizeAnalyticsProperties('bulk_selection_action', {
        surface: 'shortlist_custom',
        action: 'create_shortlist_and_add',
        selected_count: 3,
        shortlistName: 'My Secret List',
      }),
      {
        surface: 'shortlist_custom',
        action: 'create_shortlist_and_add',
        selected_count: 3,
      },
    );

    // Reject invalid enums & negative integers
    assert.equal(
      sanitizeAnalyticsProperties('command_palette_dismissed', {
        dismiss_method: 'swipe',
        query_length_bucket: 'huge',
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('mobile_more_item_selected', {
        item_group: 'unknown',
        item_id: 'secret_button',
      }),
      undefined,
    );
    assert.equal(
      sanitizeAnalyticsProperties('bulk_selection_action', {
        surface: 'invalid',
        action: 'delete_all',
        selected_count: -2,
      }),
      undefined,
    );

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r982_catalog_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    captureEvent('command_palette_dismissed', {
      dismiss_method: 'escape',
      used_search: false,
      query_length_bucket: 'empty',
      had_zero_results: false,
    });
    captureEvent('mobile_more_item_selected', {
      item_group: 'section',
      item_id: 'staff',
      is_active_section: false,
    });
    captureEvent('bulk_selection_action', {
      surface: 'squad_list',
      action: 'compare',
      selected_count: 2,
    });
    assert.equal(captured.length, 3);

    setUsageSignalsEnabled(false, storage);
    captureEvent('command_palette_zero_results', {
      query_length_bucket: 'short',
      has_loaded_save: false,
    });
    captureEvent('shortlist_controls_changed', {
      control: 'sort_key',
      list_scope: 'in_game',
      sort_key: 'age',
      direction: 'asc',
    });
    assert.equal(captured.length, 3, 'Opt-out must suppress R982 telemetry events');
  });
});
