import test from 'node:test';
import assert from 'node:assert/strict';
import type express from 'express';
import type * as Sentry from '@sentry/node';
import {
  assertRequiredServerTelemetry,
  collectStartupTelemetryWarnings,
  logStartupTelemetryWarnings,
} from '../server.ts';
import { loadServerConfig, parseBooleanEnvFlag } from './config.ts';
import {
  createServerSentryRuntime,
  scrubServerSentryEventForPrivacy,
  scrubServerSentrySpanForPrivacy,
  type ServerSentryCaptureContext,
  type ServerSentryModuleLike,
} from './sentryObservability.ts';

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

  const renderCommitFallback = loadServerConfig({
    RENDER_GIT_COMMIT: '8bc6674e34f13f315ccf20000a335b7b41002e1f',
    VERCEL_GIT_COMMIT_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  });
  assert.equal(renderCommitFallback.sentryRelease, '8bc6674e34f1');

  const vercelCommitFallback = loadServerConfig({
    VERCEL_GIT_COMMIT_SHA: 'ABCDEF1234567890abcdef1234567890abcdef12',
  });
  assert.equal(vercelCommitFallback.sentryRelease, 'abcdef123456');

  const githubShaFallback = loadServerConfig({
    GITHUB_SHA: '1234567890abcdef1234567890abcdef12345678',
  });
  assert.equal(githubShaFallback.sentryRelease, '1234567890ab');

  const explicitOverridesGitSha = loadServerConfig({
    SENTRY_RELEASE: 'v2.3.4',
    RENDER_GIT_COMMIT: '8bc6674e34f13f315ccf20000a335b7b41002e1f',
  });
  assert.equal(explicitOverridesGitSha.sentryRelease, 'v2.3.4');

  // Never fall back to VITE_SENTRY_DSN for server reporting
  const viteOnlyDsn = loadServerConfig({
    NODE_ENV: 'production',
    VITE_SENTRY_DSN: 'https://frontend@o1.ingest.de.sentry.io/999',
  });
  assert.equal(viteOnlyDsn.sentryDsn, null);
  assert.equal(viteOnlyDsn.requireSentryDsn, false);

  // REQUIRE_SENTRY_DSN opt-in boolean flag parsing
  assert.equal(parseBooleanEnvFlag(undefined), false);
  assert.equal(parseBooleanEnvFlag('false'), false);
  assert.equal(parseBooleanEnvFlag('0'), false);
  assert.equal(parseBooleanEnvFlag('true'), true);
  assert.equal(parseBooleanEnvFlag(' 1 '), true);
  assert.equal(parseBooleanEnvFlag('YES'), true);
  assert.equal(loadServerConfig({ REQUIRE_SENTRY_DSN: 'true' }).requireSentryDsn, true);
  assert.equal(loadServerConfig({ REQUIRE_SENTRY_DSN: 'false' }).requireSentryDsn, false);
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

test('createServerSentryRuntime initializes @sentry/node with beforeSend, attaches Express handler, captures with tags, and flushes cleanly', async () => {
  const initArgs: Array<Parameters<ServerSentryModuleLike['init']>[0]> = [];
  const captured: Array<{ error: unknown; context?: ServerSentryCaptureContext }> = [];
  let attachedApp: express.Express | null = null;
  let flushedTimeout: number | undefined;

  const mockSentry: ServerSentryModuleLike = {
    init: (options) => {
      initArgs.push(options);
    },
    setupExpressErrorHandler: (app) => {
      attachedApp = app;
    },
    captureException: (error, context) => {
      captured.push({ error, context });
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
  assert.equal(initArgs.length, 1);
  assert.equal(initArgs[0].dsn, 'https://key@o1.ingest.de.sentry.io/2');
  assert.equal(initArgs[0].environment, 'production');
  assert.equal(initArgs[0].release, '1.0.0');
  assert.equal(initArgs[0].tracesSampleRate, undefined);
  assert.equal(typeof initArgs[0].tracesSampler, 'function');
  assert.equal(
    initArgs[0].tracesSampler?.({
      name: 'GET /api/health',
      attributes: {},
      inheritOrSampleWith: (rate) => rate,
    }),
    0.1,
  );
  assert.equal(initArgs[0].sendDefaultPii, false);
  assert.equal(typeof initArgs[0].beforeSend, 'function');
  assert.equal(typeof initArgs[0].beforeSendTransaction, 'function');
  assert.equal(typeof initArgs[0].beforeSendSpan, 'function');

  const fakeApp = {} as express.Express;
  runtime.setupExpressErrorHandler(fakeApp);
  assert.equal(attachedApp, fakeApp);

  const err = new Error('boom');
  runtime.captureException(err);
  runtime.captureException(err, {
    tags: { requestId: 'req-1', route: '/api/fm27/tactical-chat', method: 'POST', status: '500' },
  });
  assert.deepEqual(captured, [
    { error: err, context: undefined },
    {
      error: err,
      context: {
        tags: {
          requestId: 'req-1',
          route: '/api/fm27/tactical-chat',
          method: 'POST',
          status: '500',
        },
      },
    },
  ]);

  await runtime.flush(1500);
  assert.equal(flushedTimeout, 1500);
});

test('server Sentry beforeSend strips user/request payloads and redacts secrets, PII, and .fm save filenames', () => {
  let registeredBeforeSend: Parameters<ServerSentryModuleLike['init']>[0]['beforeSend'];
  const mockSentry: ServerSentryModuleLike = {
    init: (options) => {
      registeredBeforeSend = options.beforeSend;
    },
    setupExpressErrorHandler: () => {},
    captureException: () => {},
    flush: async () => true,
  };

  createServerSentryRuntime(
    {
      dsn: 'https://key@o1.ingest.de.sentry.io/2',
      environment: 'production',
    },
    mockSentry,
  );

  assert.equal(typeof registeredBeforeSend, 'function');

  const rawEvent = {
    message:
      'Failed for manager@example.com with GEMINI_API_KEY=AIzaSySecretKeyValue1234567890 on career_save.fm',
    user: { id: 'u-1', email: 'manager@example.com', ip_address: '10.0.0.1' },
    exception: {
      values: [
        {
          type: 'Error',
          value: 'HUB_ACCESS_TOKEN=super-secret-hub-token decoding auto_save.fm for a@b.com',
          stacktrace: {
            frames: [
              {
                filename: '/Users/alice/saves/auto_save.fm',
                abs_path: '/app/tmp/career_save.fm',
                function: 'decodeSaveFor player "John Smith"',
                context_line: 'const key = "AIzaSySecretKeyValue1234567890";',
                vars: {
                  prompt: 'full tactical prompt',
                  apiKey: 'secret-key',
                  stage: 'decode',
                },
              },
            ],
          },
        },
      ],
    },
    tags: {
      requestId: 'req-123',
      route: '/api/fm27/tactical-chat',
      note: 'Bearer super-secret-bearer-token for my_club.fm',
      status: 500,
    },
    extra: {
      prompt: 'secret AI prompt',
      players: [{ name: 'John Smith' }],
      authorization: 'Bearer top-secret-token',
      safeStage: 'gemini_request',
      detail: 'email manager@example.com save my_club.fm',
    },
    breadcrumbs: [
      {
        message: 'POST /api/fm27/tactical-chat email=manager@example.com auto_save.fm',
        data: {
          body: { liveAppContext: 'squad data' },
          cookie: 'session=abc123',
          url: 'https://hub.example.com/api?token=super-secret-value#frag',
          from: 'https://hub.example.com/?tab=sync&panel=analyst',
          to: 'https://hub.example.com/squad?share=eyJ2IjoxfQ#top',
        },
      },
    ],
    request: {
      url: 'https://hub.example.com/api/fm27/tactical-chat?apiKey=secret&email=manager@example.com',
      query_string: 'apiKey=secret&email=manager@example.com',
      method: 'POST',
      headers: {
        authorization: 'Bearer top-secret-hub-token',
        cookie: 'sid=123',
      },
      cookies: { sid: '123' },
      data: { message: 'private tactical prompt', players: [{ name: 'John Smith' }] },
    },
  } as unknown as Sentry.ErrorEvent;

  const scrubbed = registeredBeforeSend!(rawEvent, {}) as unknown as Record<string, unknown>;
  assert.ok(scrubbed);

  // Stripped fields
  assert.equal('user' in scrubbed, false);
  const request = scrubbed.request as Record<string, unknown>;
  assert.equal('headers' in request, false);
  assert.equal('cookies' in request, false);
  assert.equal('data' in request, false);
  assert.equal('query_string' in request, false);
  assert.equal(request.url, 'https://hub.example.com/api/fm27/tactical-chat');
  assert.equal(request.method, 'POST');
  const firstCrumbData = (scrubbed.breadcrumbs as Array<{ data?: Record<string, unknown> }>)[0]
    ?.data;
  assert.equal(firstCrumbData?.url, 'https://hub.example.com/api');
  assert.equal(firstCrumbData?.from, 'https://hub.example.com/');
  assert.equal(firstCrumbData?.to, 'https://hub.example.com/squad');

  // Serialized event contains zero leaked secrets, emails, save filenames, or prompts
  const serialized = JSON.stringify(scrubbed);
  assert.equal(serialized.includes('AIzaSySecretKeyValue1234567890'), false);
  assert.equal(serialized.includes('super-secret-hub-token'), false);
  assert.equal(serialized.includes('super-secret-bearer-token'), false);
  assert.equal(serialized.includes('top-secret-hub-token'), false);
  assert.equal(serialized.includes('manager@example.com'), false);
  assert.equal(serialized.includes('a@b.com'), false);
  assert.equal(serialized.includes('career_save.fm'), false);
  assert.equal(serialized.includes('auto_save.fm'), false);
  assert.equal(serialized.includes('my_club.fm'), false);
  assert.equal(serialized.includes('John Smith'), false);
  assert.equal(serialized.includes('private tactical prompt'), false);
  assert.equal(serialized.includes('secret AI prompt'), false);

  // Safe diagnostic metadata is preserved
  const tags = scrubbed.tags as Record<string, unknown>;
  assert.equal(tags.requestId, 'req-123');
  assert.equal(tags.route, '/api/fm27/tactical-chat');
  assert.equal(tags.status, 500);
  const extra = scrubbed.extra as Record<string, unknown>;
  assert.equal(extra.safeStage, 'gemini_request');
  assert.equal(extra.prompt, '[omitted]');
  assert.equal(extra.players, '[omitted]');
  assert.equal(extra.authorization, '[redacted]');

  // Also supports object-shaped breadcrumbs ({ values: [...] })
  const objectBreadcrumbsEvent = scrubServerSentryEventForPrivacy({
    breadcrumbs: {
      values: [{ message: 'Loaded auto_save.fm for manager@example.com' }],
    },
  });
  assert.ok(objectBreadcrumbsEvent);
  assert.doesNotMatch(JSON.stringify(objectBreadcrumbsEvent), /auto_save\.fm|manager@example\.com/);
});

test('scrubServerSentryEventForPrivacy fails closed by returning null if scrubbing throws', () => {
  const poisonedEvent: Record<string, unknown> = {};
  Object.defineProperty(poisonedEvent, 'extra', {
    enumerable: true,
    get() {
      throw new Error('poisoned getter');
    },
  });
  assert.equal(scrubServerSentryEventForPrivacy(poisonedEvent), null);
});

test('R701: server Sentry beforeSendSpan scrubs StreamedSpanJSON query/fragment/IP/header attributes, URLs, and links while preserving safe HTTP route metadata', () => {
  let registeredBeforeSendSpan: Parameters<ServerSentryModuleLike['init']>[0]['beforeSendSpan'];
  let registeredBeforeSendTransaction: Parameters<
    ServerSentryModuleLike['init']
  >[0]['beforeSendTransaction'];

  const mockSentry: ServerSentryModuleLike = {
    init: (options) => {
      registeredBeforeSendSpan = options.beforeSendSpan;
      registeredBeforeSendTransaction = options.beforeSendTransaction;
    },
    setupExpressErrorHandler: () => {},
    captureException: () => {},
    flush: async () => true,
  };

  createServerSentryRuntime(
    {
      dsn: 'https://key@o1.ingest.de.sentry.io/2',
      environment: 'production',
    },
    mockSentry,
  );

  assert.equal(typeof registeredBeforeSendSpan, 'function');
  assert.equal(typeof registeredBeforeSendTransaction, 'function');

  const rawSpan = {
    trace_id: '0123456789abcdef0123456789abcdef',
    span_id: '0123456789abcdef',
    name: 'GET /api/fm27/usage?share=CANARY_SHARE_TOKEN_12345&email=canary@example.com#section',
    start_timestamp: 1700000000,
    end_timestamp: 1700000001,
    status: 'ok',
    is_segment: true,
    attributes: {
      'sentry.op': 'http.server',
      'sentry.origin': 'auto.http.otel.http',
      'http.request.method': 'GET',
      'http.route': '/api/fm27/usage',
      'http.response.status_code': 200,
      'url.full':
        'https://hub.example.com/api/fm27/usage?share=CANARY_SHARE_TOKEN_12345&email=canary@example.com#frag',
      'http.url': 'https://hub.example.com/Users/alice/auto_save.fm?token=secret123',
      url: {
        value: 'https://hub.example.com/?share=CANARY_SHARE_TOKEN_12345',
        unit: 'none',
      },
      'http.target': '/?share=CANARY_SHARE_TOKEN_12345&email=canary@example.com',
      'url.query': 'share=CANARY_SHARE_TOKEN_12345&email=canary@example.com',
      'url.fragment': 'frag',
      'http.query': '?share=CANARY_SHARE_TOKEN_12345',
      'http.fragment': '#frag',
      'user.ip_address': '203.0.113.42',
      'client.address': '198.51.100.7',
      'http.request.header.authorization': 'Bearer top-secret-token',
      'http.request.header.cookie': 'session=secret-cookie',
      'HTTP.REQUEST.HEADER.X-Hub-Access-Token': 'super-secret-hub-token',
      'custom.note': 'Contact canary@example.com about career_save.fm',
      apiKey: 'AIzaSySecretKeyValue1234567890',
      players: ['John Smith'],
    },
    links: [
      null,
      {
        trace_id: 'abcdef0123456789abcdef0123456789',
        span_id: 'abcdef0123456789',
        attributes: {
          'url.query': 'share=CANARY_SHARE_TOKEN_12345',
          'user.ip_address': '203.0.113.42',
          'url.full': 'https://hub.example.com/?share=CANARY_SHARE_TOKEN_12345',
          'sentry.op': 'http.client',
        },
      },
    ],
  } as unknown as Parameters<NonNullable<Sentry.NodeOptions['beforeSendSpan']>>[0];

  const scrubbed = registeredBeforeSendSpan!(rawSpan) as unknown as Record<string, unknown>;
  assert.ok(scrubbed);
  assert.equal(scrubbed.name, 'GET /api/fm27/usage');

  const attrs = scrubbed.attributes as Record<string, unknown>;
  // Safe HTTP route metadata is preserved
  assert.equal(attrs['sentry.op'], 'http.server');
  assert.equal(attrs['sentry.origin'], 'auto.http.otel.http');
  assert.equal(attrs['http.request.method'], 'GET');
  assert.equal(attrs['http.route'], '/api/fm27/usage');
  assert.equal(attrs['http.response.status_code'], 200);

  // URL attributes are sanitized
  assert.equal(attrs['url.full'], 'https://hub.example.com/api/fm27/usage');
  assert.equal(attrs['http.url'], 'https://hub.example.com/<user>/<save-file>');
  assert.deepEqual(attrs.url, { value: 'https://hub.example.com/', unit: 'none' });
  assert.equal(attrs['http.target'], '/');

  // Stripped keys and request headers are removed completely
  assert.equal('url.query' in attrs, false);
  assert.equal('url.fragment' in attrs, false);
  assert.equal('http.query' in attrs, false);
  assert.equal('http.fragment' in attrs, false);
  assert.equal('user.ip_address' in attrs, false);
  assert.equal('client.address' in attrs, false);
  assert.equal('http.request.header.authorization' in attrs, false);
  assert.equal('http.request.header.cookie' in attrs, false);
  assert.equal('HTTP.REQUEST.HEADER.X-Hub-Access-Token' in attrs, false);

  // Sensitive and omitted keys are redacted
  assert.equal(attrs.apiKey, '[redacted]');
  assert.equal(attrs.players, '[omitted]');

  // Serialized span contains zero canary/PII/header/IP strings
  const serialized = JSON.stringify(scrubbed);
  assert.equal(serialized.includes('CANARY_SHARE_TOKEN_12345'), false);
  assert.equal(serialized.includes('canary@example.com'), false);
  assert.equal(serialized.includes('203.0.113.42'), false);
  assert.equal(serialized.includes('198.51.100.7'), false);
  assert.equal(serialized.includes('top-secret-token'), false);
  assert.equal(serialized.includes('secret-cookie'), false);
  assert.equal(serialized.includes('super-secret-hub-token'), false);
  assert.equal(serialized.includes('career_save.fm'), false);
  assert.equal(serialized.includes('auto_save.fm'), false);
  assert.equal(serialized.includes('John Smith'), false);

  // Link attributes are also scrubbed
  const links = scrubbed.links as Array<Record<string, unknown> | null>;
  const linkAttrs = links[1]?.attributes as Record<string, unknown>;
  assert.equal('url.query' in linkAttrs, false);
  assert.equal('user.ip_address' in linkAttrs, false);
  assert.equal(linkAttrs['url.full'], 'https://hub.example.com/');
  assert.equal(linkAttrs['sentry.op'], 'http.client');

  // beforeSendTransaction scrubs contexts.trace.data on static transactions
  const rawTx = {
    transaction: 'GET /?share=CANARY_SHARE_TOKEN_12345',
    contexts: {
      trace: {
        op: 'http.server',
        data: {
          'http.route': '/',
          'url.full': 'https://hub.example.com/?share=CANARY_SHARE_TOKEN_12345',
          'url.query': 'share=CANARY_SHARE_TOKEN_12345',
          'user.ip_address': '203.0.113.42',
          'http.request.header.cookie': 'sid=123',
        },
      },
    },
  } as unknown as Parameters<NonNullable<Sentry.NodeOptions['beforeSendTransaction']>>[0];
  const scrubbedTx = registeredBeforeSendTransaction!(rawTx, {}) as unknown as Record<
    string,
    unknown
  >;
  assert.ok(scrubbedTx);
  assert.equal(scrubbedTx.transaction, 'GET /');
  const traceData = (
    (scrubbedTx.contexts as Record<string, unknown>).trace as Record<string, unknown>
  ).data as Record<string, unknown>;
  assert.equal(traceData['http.route'], '/');
  assert.equal(traceData['url.full'], 'https://hub.example.com/');
  assert.equal('url.query' in traceData, false);
  assert.equal('user.ip_address' in traceData, false);
  assert.equal('http.request.header.cookie' in traceData, false);
});

test('R701: scrubServerSentrySpanForPrivacy fails safely by clearing attributes and redacting name without returning null', () => {
  // Non-record values pass through unchanged
  assert.equal(scrubServerSentrySpanForPrivacy(null as unknown as Record<string, unknown>), null);

  // Array attributes are cleared to {}
  const arrayAttrsSpan = {
    name: 'GET /?share=secret',
    attributes: ['unexpected'],
  };
  const scrubbedArrayAttrs = scrubServerSentrySpanForPrivacy(arrayAttrsSpan);
  assert.equal(scrubbedArrayAttrs.name, 'GET /');
  assert.deepEqual(scrubbedArrayAttrs.attributes, {});

  // Mutable span whose attribute getter throws: clears attributes and redacts name in place
  const throwingAttrObj: Record<string, unknown> = {};
  Object.defineProperty(throwingAttrObj, 'boom', {
    enumerable: true,
    get() {
      throw new Error('poisoned attribute getter');
    },
  });
  const mutablePoisonedSpan: Record<string, unknown> = {
    trace_id: 'trace-1',
    span_id: 'span-1',
    name: 'GET /?share=CANARY_SHARE_TOKEN_12345',
    attributes: throwingAttrObj,
    links: [{ trace_id: 't', span_id: 's' }],
  };
  const fallbackMutable = scrubServerSentrySpanForPrivacy(mutablePoisonedSpan);
  assert.ok(fallbackMutable);
  assert.equal(fallbackMutable.name, '[redacted]');
  assert.deepEqual(fallbackMutable.attributes, {});
  assert.equal('links' in fallbackMutable, false);

  // Non-writable/getter-only attributes on span: returns fresh safe copy rather than throwing or returning null
  const getterOnlySpan: Record<string, unknown> = {
    trace_id: 'trace-2',
    span_id: 'span-2',
    start_timestamp: 1700000000,
    status: 'ok',
    is_segment: true,
  };
  Object.defineProperty(getterOnlySpan, 'attributes', {
    enumerable: true,
    get() {
      throw new Error('poisoned top-level attributes getter');
    },
  });
  const fallbackCopy = scrubServerSentrySpanForPrivacy(getterOnlySpan);
  assert.ok(fallbackCopy);
  assert.equal(fallbackCopy.name, '[redacted]');
  assert.deepEqual(fallbackCopy.attributes, {});
  assert.equal(fallbackCopy.trace_id, 'trace-2');
  assert.equal(fallbackCopy.span_id, 'span-2');
  assert.equal(fallbackCopy.status, 'ok');
});

test('createServerSentryRuntime tolerates captureException and flush failures', async () => {
  const mockSentry: ServerSentryModuleLike = {
    init: () => {},
    setupExpressErrorHandler: () => {},
    captureException: () => {
      throw new Error('sentry transport error');
    },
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
  assert.doesNotThrow(() => runtime.captureException(new Error('boom')));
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

test('collectStartupTelemetryWarnings checks sentryRuntime.enabled or falls back to config.sentryDsn', () => {
  const prodWithoutDsn = loadServerConfig({
    NODE_ENV: 'production',
    VITE_SENTRY_DSN: 'https://frontend-only@o1.ingest.de.sentry.io/1',
  });
  const warningsWithoutRuntime = collectStartupTelemetryWarnings(prodWithoutDsn);
  assert.equal(warningsWithoutRuntime.length, 1);
  assert.match(warningsWithoutRuntime[0], /SENTRY_DSN is unset in production/i);

  // Explicit runtime overrides config.sentryDsn
  assert.deepEqual(collectStartupTelemetryWarnings(prodWithoutDsn, { enabled: true }), []);

  const prodWithDsn = loadServerConfig({
    NODE_ENV: 'production',
    SENTRY_DSN: 'https://server@o1.ingest.de.sentry.io/2',
  });
  assert.deepEqual(collectStartupTelemetryWarnings(prodWithDsn), []);
  const runtimeDisabledWarnings = collectStartupTelemetryWarnings(prodWithDsn, { enabled: false });
  assert.equal(runtimeDisabledWarnings.length, 1);
  assert.match(runtimeDisabledWarnings[0], /SENTRY_DSN is unset in production/i);
});

test('assertRequiredServerTelemetry enforces REQUIRE_SENTRY_DSN without accepting VITE_SENTRY_DSN', () => {
  const optionalConfig = loadServerConfig({
    NODE_ENV: 'production',
    REQUIRE_SENTRY_DSN: 'false',
  });
  assert.doesNotThrow(() => assertRequiredServerTelemetry(optionalConfig, { enabled: false }));

  const requiredMissingDsn = loadServerConfig({
    NODE_ENV: 'production',
    REQUIRE_SENTRY_DSN: 'true',
    VITE_SENTRY_DSN: 'https://frontend-only@o1.ingest.de.sentry.io/1',
  });
  assert.throws(
    () => assertRequiredServerTelemetry(requiredMissingDsn),
    /REQUIRE_SENTRY_DSN is enabled.*SENTRY_DSN is unset/i,
  );
  assert.throws(
    () => assertRequiredServerTelemetry(requiredMissingDsn, { enabled: false }),
    /REQUIRE_SENTRY_DSN is enabled.*never reuse VITE_SENTRY_DSN/i,
  );
  assert.doesNotThrow(() => assertRequiredServerTelemetry(requiredMissingDsn, { enabled: true }));

  const requiredWithDsn = loadServerConfig({
    NODE_ENV: 'production',
    REQUIRE_SENTRY_DSN: '1',
    SENTRY_DSN: 'https://server@o1.ingest.de.sentry.io/2',
  });
  assert.doesNotThrow(() => assertRequiredServerTelemetry(requiredWithDsn));
  assert.doesNotThrow(() => assertRequiredServerTelemetry(requiredWithDsn, { enabled: true }));
  assert.throws(
    () => assertRequiredServerTelemetry(requiredWithDsn, { enabled: false }),
    /REQUIRE_SENTRY_DSN is enabled/i,
  );
});

test('R739: createServerSentryRuntime setupExpressErrorHandler suppresses Sentry capture for opted-out requests while capturing non-opted-out errors', () => {
  const registeredMiddlewares: Array<(...args: unknown[]) => unknown> = [];
  const sentryHandledErrors: unknown[] = [];

  const mockSentry: ServerSentryModuleLike = {
    init: () => {},
    setupExpressErrorHandler: (app) => {
      app.use((_req: express.Request, _res: express.Response, next: express.NextFunction) => {
        next();
      });
      app.use(
        (
          err: unknown,
          _req: express.Request,
          res: express.Response,
          next: express.NextFunction,
        ) => {
          sentryHandledErrors.push(err);
          (res as express.Response & { sentry?: string }).sentry = 'evt-123';
          next(err);
        },
      );
    },
    captureException: () => {},
    flush: async () => true,
  };

  const runtime = createServerSentryRuntime(
    { dsn: 'https://key@o1.ingest.de.sentry.io/2', environment: 'production' },
    mockSentry,
  );

  const fakeExpressApp = {
    use: (...handlers: Array<(...args: unknown[]) => unknown>) => {
      registeredMiddlewares.push(...handlers);
    },
  } as unknown as express.Express;

  runtime.setupExpressErrorHandler(fakeExpressApp);
  assert.equal(registeredMiddlewares.length, 2);

  const [reqMiddleware, errMiddleware] = registeredMiddlewares;

  // Opted-out headers bypass Sentry middleware and still invoke next / next(err)
  for (const optOutHeaders of [
    { 'x-fm27-telemetry-opt-out': '1' },
    { 'sec-gpc': '1' },
    { dnt: '1' },
  ]) {
    let reqNextCalled = false;
    reqMiddleware({ headers: optOutHeaders }, {}, () => {
      reqNextCalled = true;
    });
    assert.equal(reqNextCalled, true);

    const err = new Error('opted-out-boom');
    const res: { sentry?: string } = {};
    let forwardedErr: unknown;
    errMiddleware(err, { headers: optOutHeaders }, res, (nextErr?: unknown) => {
      forwardedErr = nextErr;
    });
    assert.equal(forwardedErr, err);
    assert.equal(res.sentry, undefined);
  }
  assert.equal(sentryHandledErrors.length, 0);

  // Non-opted-out request IS forwarded to Sentry error handler
  const normalErr = new Error('normal-boom');
  const normalRes: { sentry?: string } = {};
  let normalForwarded: unknown;
  errMiddleware(normalErr, { headers: {} }, normalRes, (nextErr?: unknown) => {
    normalForwarded = nextErr;
  });
  assert.equal(normalForwarded, normalErr);
  assert.equal(normalRes.sentry, 'evt-123');
  assert.deepEqual(sentryHandledErrors, [normalErr]);
});

test('R796: createServerSentryRuntime tracesSampler, beforeSend, and beforeSendTransaction suppress opted-out requests and fail closed', () => {
  const initArgs: Array<Parameters<ServerSentryModuleLike['init']>[0]> = [];

  const mockSentry: ServerSentryModuleLike = {
    init: (options) => {
      initArgs.push(options);
    },
    setupExpressErrorHandler: () => {},
    captureException: () => {},
    flush: async () => true,
  };

  createServerSentryRuntime(
    {
      dsn: 'https://key@o1.ingest.de.sentry.io/2',
      environment: 'production',
      tracesSampleRate: 0.25,
    },
    mockSentry,
  );

  assert.equal(initArgs.length, 1);
  const { tracesSampler, beforeSend, beforeSendTransaction } = initArgs[0];
  assert.equal(typeof tracesSampler, 'function');
  assert.equal(typeof beforeSend, 'function');
  assert.equal(typeof beforeSendTransaction, 'function');

  const makeSamplingContext = (extra: Record<string, unknown>) =>
    ({
      name: 'POST /api/fm27/tactical-chat',
      attributes: {},
      inheritOrSampleWith: (rate: number) => rate,
      ...extra,
    }) as Parameters<NonNullable<typeof tracesSampler>>[0];

  // Opted-out headers return 0 even when parentSampled is true
  for (const optOutHeaders of [
    { 'x-fm27-telemetry-opt-out': '1' },
    { 'Sec-GPC': '1' },
    { DNT: '1' },
  ]) {
    assert.equal(
      tracesSampler?.(
        makeSamplingContext({
          parentSampled: true,
          normalizedRequest: { headers: optOutHeaders },
        }),
      ),
      0,
    );
    assert.equal(
      tracesSampler?.(
        makeSamplingContext({
          parentSampled: true,
          request: { headers: optOutHeaders },
        }),
      ),
      0,
    );
  }

  // Non-opted-out requests and spans without HTTP headers receive the configured sample rate
  assert.equal(
    tracesSampler?.(
      makeSamplingContext({
        normalizedRequest: { headers: { 'x-fm27-telemetry-opt-out': '0', dnt: '0' } },
      }),
    ),
    0.25,
  );
  assert.equal(tracesSampler?.(makeSamplingContext({})), 0.25);

  // Throwing header inspection fails closed (returns 0)
  const throwingContext = makeSamplingContext({});
  Object.defineProperty(throwingContext, 'normalizedRequest', {
    get() {
      throw new Error('corrupt sampling context');
    },
  });
  assert.equal(tracesSampler?.(throwingContext), 0);

  // beforeSend and beforeSendTransaction drop opted-out events before scrubbing strips headers
  for (const optOutHeaders of [
    { 'x-fm27-telemetry-opt-out': '1' },
    { 'Sec-GPC': '1' },
    { DNT: '1' },
  ]) {
    const errorEvent = {
      message: 'opted-out error',
      request: {
        url: 'https://hub.example/api/fm27/tactical-chat',
        headers: optOutHeaders,
      },
    } as unknown as Sentry.ErrorEvent;
    assert.equal(beforeSend?.(errorEvent, {}), null);

    const txEvent = {
      type: 'transaction',
      transaction: 'POST /api/fm27/tactical-chat',
      request: {
        url: 'https://hub.example/api/fm27/tactical-chat',
        headers: optOutHeaders,
      },
    } as unknown as Parameters<NonNullable<typeof beforeSendTransaction>>[0];
    assert.equal(beforeSendTransaction?.(txEvent, {}), null);
  }

  // Throwing event header getter fails closed (returns null)
  const throwingEvent = {} as unknown as Sentry.ErrorEvent;
  Object.defineProperty(throwingEvent, 'request', {
    get() {
      throw new Error('corrupt event request');
    },
  });
  assert.equal(beforeSend?.(throwingEvent, {}), null);

  // Non-opted-out events and transactions are scrubbed and preserved (with request.headers stripped)
  const normalEvent = {
    message: 'normal error',
    request: {
      url: 'https://hub.example/api/fm27/tactical-chat?token=secret',
      headers: { 'user-agent': 'FM27-Test' },
    },
  } as unknown as Sentry.ErrorEvent;
  const scrubbedEvent = beforeSend?.(normalEvent, {});
  assert.ok(scrubbedEvent);
  assert.equal(scrubbedEvent.request?.headers, undefined);

  const normalTx = {
    type: 'transaction',
    transaction: 'POST /api/fm27/tactical-chat',
    request: {
      url: 'https://hub.example/api/fm27/tactical-chat?token=secret',
      headers: { 'user-agent': 'FM27-Test' },
    },
  } as unknown as Parameters<NonNullable<typeof beforeSendTransaction>>[0];
  const scrubbedTx = beforeSendTransaction?.(normalTx, {});
  assert.ok(scrubbedTx);
  assert.equal((scrubbedTx as { request?: { headers?: unknown } }).request?.headers, undefined);
});

test('R835: scrubServerSentryEventForPrivacy strips server_name, request.env, and metadata contexts, redacts sensitive tags and custom contexts, and fails closed on throwing getters', () => {
  const rawEvent = {
    message: 'Server decode failure',
    server_name: 'render-prod-worker-01.internal',
    tags: {
      requestId: 'req-r835',
      route: '/api/fm27/decode-save',
      status: 500,
      club_name: 'KVV Zelzate',
      player_name: 'John Smith',
      api_token: 987654321,
      prompt: 'sell everyone',
      note: 'failed reading "KVV Zelzate 3.10.27.fm"',
    },
    contexts: {
      device: { model: 'iPhone 16 Pro', family: 'iOS' },
      OS: { name: 'Linux', version: '6.8.0' },
      browser: { name: 'Chrome', version: '132.0' },
      culture: { timezone: 'Europe/Brussels', locale: 'en-GB' },
      gpu: { name: 'Apple M3' },
      Client_OS: { name: 'macOS', version: '15.2' },
      trace: {
        trace_id: '0123456789abcdef0123456789abcdef',
        span_id: '0123456789abcdef',
        op: 'http.server',
        data: {
          'http.route': '/api/fm27/decode-save',
          'user.ip_address': '203.0.113.10',
        },
      },
      custom_save: {
        club_name: 'KVV Zelzate',
        api_key: 'secret-key-1234',
        stage: 'decode',
        detail: 'C:\\Users\\Alice\\KVV Zelzate 3.10.27.fm',
      },
      players: [{ name: 'John Smith' }],
      auth_token: 'bearer-secret-token',
    },
    request: {
      url: 'https://hub.example.com/api/fm27/decode-save?token=secret',
      method: 'POST',
      env: { REMOTE_ADDR: '203.0.113.10', SERVER_NAME: 'internal-host' },
    },
  };

  const scrubbed = scrubServerSentryEventForPrivacy(rawEvent) as Record<string, unknown> | null;
  assert.ok(scrubbed);
  assert.equal('server_name' in scrubbed, false);

  const request = scrubbed.request as Record<string, unknown>;
  assert.equal('env' in request, false);
  assert.equal(request.url, 'https://hub.example.com/api/fm27/decode-save');
  assert.equal(request.method, 'POST');

  const tags = scrubbed.tags as Record<string, unknown>;
  assert.equal(tags.requestId, 'req-r835');
  assert.equal(tags.route, '/api/fm27/decode-save');
  assert.equal(tags.status, 500);
  assert.equal(tags.club_name, '[omitted]');
  assert.equal(tags.player_name, '[omitted]');
  assert.equal(tags.api_token, '[redacted]');
  assert.equal(tags.prompt, '[omitted]');
  assert.equal(tags.note, 'failed reading "<save-file>"');

  const contexts = scrubbed.contexts as Record<string, unknown>;
  for (const stripped of ['device', 'OS', 'browser', 'culture', 'gpu', 'Client_OS']) {
    assert.equal(stripped in contexts, false);
  }
  const trace = contexts.trace as Record<string, unknown>;
  assert.equal(trace.trace_id, '0123456789abcdef0123456789abcdef');
  assert.equal(trace.span_id, '0123456789abcdef');
  assert.equal((trace.data as Record<string, unknown>)['http.route'], '/api/fm27/decode-save');
  assert.equal('user.ip_address' in (trace.data as Record<string, unknown>), false);

  const customSave = contexts.custom_save as Record<string, unknown>;
  assert.equal(customSave.club_name, '[omitted]');
  assert.equal(customSave.api_key, '[redacted]');
  assert.equal(customSave.stage, 'decode');
  assert.equal(customSave.detail, 'C:\\<user>\\<save-file>');
  assert.equal(contexts.players, '[omitted]');
  assert.equal(contexts.auth_token, '[redacted]');

  const serialized = JSON.stringify(scrubbed);
  assert.doesNotMatch(
    serialized,
    /render-prod-worker|iPhone 16 Pro|Europe\/Brussels|203\.0\.113\.10|KVV Zelzate|John Smith|987654321|sell everyone|secret-key-1234|bearer-secret-token|Alice/,
  );

  // Throwing getters on contexts, tags, or request fail closed (return null)
  for (const field of ['contexts', 'tags', 'request'] as const) {
    const poisoned: Record<string, unknown> = { message: 'boom' };
    Object.defineProperty(poisoned, field, {
      enumerable: true,
      get() {
        throw new Error(`poisoned ${field}`);
      },
    });
    assert.equal(scrubServerSentryEventForPrivacy(poisoned), null);
  }
});

test('R847: server Sentry scrubbers sanitize contexts.trace.description and stack frame URLs, strip http.response.header.* attributes, and redact set-piece filenames', () => {
  const scrubbedEvent = scrubServerSentryEventForPrivacy({
    message:
      'Set piece decode error on kvv-zelzate-set-pieces-pack.fmf and attacking_near.acspr and defending_box.dcspr',
    exception: {
      values: [
        {
          type: 'Error',
          value: 'Bad routine files: fk_att.afkspr, fk_def.dfkspr, throw_in.tispr',
          stacktrace: {
            frames: [
              {
                filename: 'https://hub.example.com/assets/worker.js?share=CANARY_SHARE#stack',
                abs_path: 'https://hub.example.com/Users/alice/bundle.js?token=secret123#frag',
                function: 'parseRoutine ? runA : runB',
                context_line: 'return cond ? "#ok" : fallback;',
              },
            ],
          },
        },
      ],
    },
    contexts: {
      trace: {
        trace_id: '0123456789abcdef0123456789abcdef',
        span_id: '0123456789abcdef',
        description: 'POST /api/fm27/decode-save?share=CANARY_SHARE&email=mgr@example.com#top',
        data: {
          'http.route': '/api/fm27/decode-save',
          'http.response.status_code': 500,
          'http.response.header.set-cookie': 'sid=top-secret-cookie',
          'HTTP.RESPONSE.HEADER.Set-Cookie': 'sid=upper-secret-cookie',
          'http.request.header.authorization': 'Bearer secret-bearer',
        },
      },
    },
  }) as Record<string, unknown> | null;

  assert.ok(scrubbedEvent);
  assert.equal(
    scrubbedEvent.message,
    'Set piece decode error on <export-file> and <export-file> and <export-file>',
  );

  const exceptionValues = (scrubbedEvent.exception as { values: Array<Record<string, unknown>> })
    .values;
  assert.equal(
    exceptionValues[0].value,
    'Bad routine files: <export-file>, <export-file>, <export-file>',
  );
  const frame = (exceptionValues[0].stacktrace as { frames: Array<Record<string, unknown>> })
    .frames[0];
  assert.equal(frame.filename, 'https://hub.example.com/assets/worker.js');
  assert.equal(frame.abs_path, 'https://hub.example.com/<user>/bundle.js');
  assert.equal(frame.function, 'parseRoutine ? runA : runB');
  assert.equal(frame.context_line, 'return cond ? "#ok" : fallback;');

  const trace = (scrubbedEvent.contexts as Record<string, Record<string, unknown>>).trace;
  assert.equal(trace.description, 'POST /api/fm27/decode-save');
  const traceData = trace.data as Record<string, unknown>;
  assert.equal(traceData['http.route'], '/api/fm27/decode-save');
  assert.equal(traceData['http.response.status_code'], 500);
  assert.equal('http.response.header.set-cookie' in traceData, false);
  assert.equal('HTTP.RESPONSE.HEADER.Set-Cookie' in traceData, false);
  assert.equal('http.request.header.authorization' in traceData, false);

  const scrubbedSpan = scrubServerSentrySpanForPrivacy({
    name: 'POST /api/fm27/decode-save?share=CANARY_SHARE',
    attributes: {
      'http.response.status_code': 200,
      'http.response.header.set-cookie': 'sid=span-cookie',
      'HTTP.RESPONSE.HEADER.Location': 'https://hub.example.com/?share=CANARY_SHARE',
      'http.request.header.cookie': 'sid=req-cookie',
    },
  });
  assert.equal(scrubbedSpan.name, 'POST /api/fm27/decode-save');
  assert.equal(scrubbedSpan.attributes['http.response.status_code'], 200);
  assert.equal('http.response.header.set-cookie' in scrubbedSpan.attributes, false);
  assert.equal('HTTP.RESPONSE.HEADER.Location' in scrubbedSpan.attributes, false);
  assert.equal('http.request.header.cookie' in scrubbedSpan.attributes, false);

  const serialized = JSON.stringify({ scrubbedEvent, scrubbedSpan });
  assert.doesNotMatch(
    serialized,
    /CANARY_SHARE|top-secret-cookie|upper-secret-cookie|span-cookie|req-cookie|secret-bearer|kvv-zelzate|attacking_near\.acspr|defending_box\.dcspr|fk_att\.afkspr|fk_def\.dfkspr|throw_in\.tispr/,
  );
});

test('R958: createServerSentryRuntime covers Express array/non-function middleware args, non-opted-out request handlers, non-object sampling contexts, and captureException with context', () => {
  const initArgs: Array<Parameters<ServerSentryModuleLike['init']>[0]> = [];
  const capturedCalls: Array<{ error: unknown; context?: unknown }> = [];
  const receivedUseArgs: unknown[][] = [];
  let reqHandlerInvoked = 0;

  const mockSentry: ServerSentryModuleLike = {
    init: (options) => {
      initArgs.push(options);
    },
    setupExpressErrorHandler: (app) => {
      if (!app || typeof app.use !== 'function') return;
      // Access non-use property and method on proxied app
      const settings = (app as unknown as { settings?: { env?: string }; getTag?: () => string })
        .settings;
      assert.equal(settings?.env, 'test');
      assert.equal((app as unknown as { getTag?: () => string }).getTag?.(), 'bound-app');

      // Register path string + array of handlers including a non-function item and a 3-arg request handler
      (app.use as (...args: unknown[]) => void)('/api', [
        'non-fn-item',
        (_req: express.Request, _res: express.Response, next: express.NextFunction) => {
          reqHandlerInvoked += 1;
          next();
        },
      ]);
    },
    captureException: (error, context) => {
      capturedCalls.push({ error, context });
    },
    flush: async () => true,
  };

  const runtime = createServerSentryRuntime(
    {
      dsn: 'https://key@o1.ingest.de.sentry.io/2',
      environment: 'development',
      release: '1.2.3',
    },
    mockSentry,
  );

  // Non-object samplingContext falls back to development default sample rate (1.0)
  const { tracesSampler } = initArgs[0];
  assert.equal(tracesSampler?.(null as never), 1.0);
  assert.equal(tracesSampler?.('not-an-object' as never), 1.0);

  // Non-Express / null app passes through safely without throwing
  assert.doesNotThrow(() => runtime.setupExpressErrorHandler(null as unknown as express.Express));

  // Proxy wraps array handlers, leaves strings intact, and invokes non-opted-out 3-arg handler
  const fakeApp = {
    tag: 'bound-app',
    settings: { env: 'test' },
    getTag() {
      return this.tag;
    },
    use: (...args: unknown[]) => {
      receivedUseArgs.push(args);
    },
  };

  runtime.setupExpressErrorHandler(fakeApp as unknown as express.Express);
  assert.equal(receivedUseArgs.length, 1);
  assert.equal(receivedUseArgs[0][0], '/api');
  const wrappedArray = receivedUseArgs[0][1] as unknown[];
  assert.equal(wrappedArray[0], 'non-fn-item');
  const wrappedReqHandler = wrappedArray[1] as (
    req: unknown,
    res: unknown,
    next: () => void,
  ) => void;
  let nextCalled = false;
  wrappedReqHandler({ headers: {} }, {}, () => {
    nextCalled = true;
  });
  assert.equal(reqHandlerInvoked, 1);
  assert.equal(nextCalled, true);

  // captureException forwards optional context when provided
  const err = new Error('with-context');
  runtime.captureException(err, { tags: { route: '/api/health' } });
  assert.deepEqual(capturedCalls, [{ error: err, context: { tags: { route: '/api/health' } } }]);
});
