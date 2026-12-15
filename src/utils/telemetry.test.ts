import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  DEFAULT_POSTHOG_HOST,
  initClientTelemetry,
  initTelemetry,
  normalizeEnvValue,
  resetTelemetryStateForTests,
  type PostHogInitOptions,
  type SentryInitOptions,
} from './telemetry.ts';

test('normalizeEnvValue trims valid strings and rejects empty or non-string values', () => {
  assert.equal(normalizeEnvValue(undefined), undefined);
  assert.equal(normalizeEnvValue(null), undefined);
  assert.equal(normalizeEnvValue(42), undefined);
  assert.equal(normalizeEnvValue(''), undefined);
  assert.equal(normalizeEnvValue('   \t\n '), undefined);
  assert.equal(normalizeEnvValue('  https://example.com  '), 'https://example.com');
});

test('initClientTelemetry is a clean no-op when env vars are unset', async () => {
  resetTelemetryStateForTests();
  const result = await initClientTelemetry();
  assert.deepEqual(result, { sentry: false, posthog: false });
});

test('initTelemetry skips loading SDKs when env vars are missing or whitespace', async () => {
  resetTelemetryStateForTests();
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
  resetTelemetryStateForTests();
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
  assert.deepEqual(sentryCalls, [
    {
      dsn: 'https://public@o123.ingest.sentry.io/456',
      environment: 'production',
      release: '1.0.0',
      sendDefaultPii: false,
    },
  ]);
});

test('initTelemetry initializes PostHog with default host and replay/heatmap options', async () => {
  resetTelemetryStateForTests();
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
  assert.deepEqual(posthogCalls, [
    {
      key: 'phc_test_key_123',
      options: {
        api_host: DEFAULT_POSTHOG_HOST,
        autocapture: true,
        capture_pageview: true,
        capture_pageleave: true,
        enable_heatmaps: true,
        disable_session_recording: false,
        capture_exceptions: {
          capture_unhandled_errors: true,
          capture_unhandled_rejections: true,
          capture_console_errors: false,
        },
      },
    },
  ]);
});

test('initTelemetry initializes both Sentry and PostHog with custom host and stays idempotent', async () => {
  resetTelemetryStateForTests();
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
  resetTelemetryStateForTests();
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

test('telemetry uses dynamic imports and main.tsx wires Vercel Analytics and SpeedInsights', () => {
  const telemetrySource = readFileSync(new URL('./telemetry.ts', import.meta.url), 'utf8');
  const mainSource = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');

  assert.doesNotMatch(telemetrySource, /^import\s+.*['"]@sentry\/react['"]/m);
  assert.doesNotMatch(telemetrySource, /^import\s+.*['"]posthog-js['"]/m);
  assert.match(telemetrySource, /import\(['"]@sentry\/react['"]\)/);
  assert.match(telemetrySource, /import\(['"]posthog-js['"]\)/);

  assert.match(mainSource, /from\s+['"]@vercel\/analytics\/react['"]/);
  assert.match(mainSource, /from\s+['"]@vercel\/speed-insights\/react['"]/);
  assert.match(mainSource, /<Analytics\s*\/>/);
  assert.match(mainSource, /<SpeedInsights\s*\/>/);
  assert.match(mainSource, /initClientTelemetry\(\)/);
});
