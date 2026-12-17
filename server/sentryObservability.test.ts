import test from 'node:test';
import assert from 'node:assert/strict';
import type express from 'express';
import { logStartupTelemetryWarnings } from '../server.ts';
import { loadServerConfig } from './config.ts';
import { createServerSentryRuntime, type ServerSentryModuleLike } from './sentryObservability.ts';

test('loadServerConfig loads optional server Sentry settings with environment-aware sample rates', () => {
  const devUnset = loadServerConfig({});
  assert.equal(devUnset.sentryDsn, null);
  assert.equal(devUnset.sentryEnvironment, 'development');
  assert.equal(devUnset.sentryRelease, null);
  assert.equal(devUnset.sentryTracesSampleRate, 1.0);

  const prodDefaults = loadServerConfig({
    NODE_ENV: 'production',
    SENTRY_DSN: '  https://key@o1.ingest.de.sentry.io/2  ',
    SENTRY_RELEASE: '1.0.0',
  });
  assert.equal(prodDefaults.sentryDsn, 'https://key@o1.ingest.de.sentry.io/2');
  assert.equal(prodDefaults.sentryEnvironment, 'production');
  assert.equal(prodDefaults.sentryRelease, '1.0.0');
  assert.equal(prodDefaults.sentryTracesSampleRate, 0.1);

  const explicitRate = loadServerConfig({
    NODE_ENV: 'production',
    SENTRY_ENVIRONMENT: 'staging',
    SENTRY_TRACES_SAMPLE_RATE: '0.25',
  });
  assert.equal(explicitRate.sentryEnvironment, 'staging');
  assert.equal(explicitRate.sentryTracesSampleRate, 0.25);
});

test('createServerSentryRuntime is a strict no-op when SENTRY_DSN is unset', async () => {
  let initCalls = 0;
  let handlerCalls = 0;
  let captureCalls = 0;
  let flushCalls = 0;

  const mockSentry: ServerSentryModuleLike = {
    init: () => {
      initCalls += 1;
    },
    setupExpressErrorHandler: () => {
      handlerCalls += 1;
    },
    captureException: () => {
      captureCalls += 1;
    },
    flush: async () => {
      flushCalls += 1;
      return true;
    },
  };

  const runtime = createServerSentryRuntime({ dsn: '   ' }, mockSentry);
  assert.equal(runtime.enabled, false);
  runtime.setupExpressErrorHandler({} as express.Express);
  runtime.captureException(new Error('ignored'));
  await runtime.flush();

  assert.equal(initCalls, 0);
  assert.equal(handlerCalls, 0);
  assert.equal(captureCalls, 0);
  assert.equal(flushCalls, 0);
});

test('createServerSentryRuntime initializes @sentry/node, attaches Express handler, captures, and flushes cleanly', async () => {
  const initArgs: unknown[] = [];
  const captured: unknown[] = [];
  let attachedApp: express.Express | null = null;
  let flushedTimeout: number | undefined;

  const mockSentry: ServerSentryModuleLike = {
    init: (options) => {
      initArgs.push(options);
    },
    setupExpressErrorHandler: (app) => {
      attachedApp = app;
    },
    captureException: (error) => {
      captured.push(error);
    },
    flush: async (timeoutMs) => {
      flushedTimeout = timeoutMs;
      return true;
    },
  };

  const runtime = createServerSentryRuntime(
    {
      dsn: 'https://key@o1.ingest.de.sentry.io/2',
      environment: 'production',
      release: '1.0.0',
    },
    mockSentry,
  );

  assert.equal(runtime.enabled, true);
  assert.deepEqual(initArgs, [
    {
      dsn: 'https://key@o1.ingest.de.sentry.io/2',
      environment: 'production',
      release: '1.0.0',
      tracesSampleRate: 0.1,
      sendDefaultPii: false,
    },
  ]);

  const fakeApp = {} as express.Express;
  runtime.setupExpressErrorHandler(fakeApp);
  assert.equal(attachedApp, fakeApp);

  const err = new Error('boom');
  runtime.captureException(err);
  assert.deepEqual(captured, [err]);

  await runtime.flush(1500);
  assert.equal(flushedTimeout, 1500);
});

test('createServerSentryRuntime tolerates flush failures on shutdown', async () => {
  const mockSentry: ServerSentryModuleLike = {
    init: () => {},
    setupExpressErrorHandler: () => {},
    captureException: () => {},
    flush: async () => {
      throw new Error('network unreachable');
    },
  };

  const runtime = createServerSentryRuntime(
    {
      dsn: 'https://key@o1.ingest.de.sentry.io/2',
      environment: 'development',
    },
    mockSentry,
  );

  assert.equal(runtime.enabled, true);
  await assert.doesNotReject(() => runtime.flush());
});

test('logStartupTelemetryWarnings warns in production when SENTRY_DSN is unset and on PostHog host mismatch', () => {
  const prodWarnings: string[] = [];
  const prodConfig = loadServerConfig({
    NODE_ENV: 'production',
    POSTHOG_HOST: 'https://us.i.posthog.com',
    VITE_POSTHOG_HOST: 'https://eu.i.posthog.com',
  });
  const disabledSentry = createServerSentryRuntime({ dsn: prodConfig.sentryDsn });

  const emitted = logStartupTelemetryWarnings(prodConfig, disabledSentry, (msg) => {
    prodWarnings.push(msg);
  });
  assert.equal(emitted.length, 2);
  assert.deepEqual(prodWarnings, emitted);
  assert.match(prodWarnings[0], /PostHog host mismatch/i);
  assert.match(prodWarnings[1], /SENTRY_DSN is unset in production/i);

  // Development with unset SENTRY_DSN and aligned EU hosts emits zero warnings
  const devWarnings: string[] = [];
  const devConfig = loadServerConfig({
    NODE_ENV: 'development',
    POSTHOG_HOST: 'https://eu.i.posthog.com',
    VITE_POSTHOG_HOST: 'https://eu.i.posthog.com',
  });
  logStartupTelemetryWarnings(devConfig, undefined, (msg) => {
    devWarnings.push(msg);
  });
  assert.deepEqual(devWarnings, []);

  // Production with SENTRY_DSN configured emits zero warnings
  const configuredWarnings: string[] = [];
  const configuredProd = loadServerConfig({
    NODE_ENV: 'production',
    POSTHOG_HOST: 'https://eu.i.posthog.com',
    VITE_POSTHOG_HOST: 'https://eu.i.posthog.com',
    SENTRY_DSN: 'https://key@o1.ingest.de.sentry.io/2',
  });
  logStartupTelemetryWarnings(configuredProd, { enabled: true }, (msg) => {
    configuredWarnings.push(msg);
  });
  assert.deepEqual(configuredWarnings, []);
});
