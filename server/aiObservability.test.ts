import test from 'node:test';
import assert from 'node:assert/strict';
import type { GenerateContentParameters, GenerateContentResponse } from '@google/genai';
import {
  buildPostHogMonitoringArgs,
  createAiObservabilityRuntime,
  DEFAULT_AI_DISTINCT_ID,
  extractValidatedSessionId,
  isTelemetryOptOutRequest,
  TELEMETRY_OPT_OUT_HEADER,
  TELEMETRY_SESSION_HEADER,
  type PostHogMonitoringArgs,
} from './aiObservability.ts';
import {
  DEFAULT_POSTHOG_HOST,
  loadServerConfig,
  normalizePostHogHost,
  resolvePostHogHostOrigin,
  resolveServerPostHogConfig,
} from './config.ts';
import { GeminiService } from './geminiService.ts';

test('loadServerConfig loads optional PostHog AI observability settings with privacyMode enforced', () => {
  const unset = loadServerConfig({});
  assert.equal(unset.posthogApiKey, null);
  assert.equal(unset.posthogHost, DEFAULT_POSTHOG_HOST);
  assert.equal(unset.posthogAiPrivacyMode, true);

  const explicit = loadServerConfig({
    POSTHOG_API_KEY: '  phc_server_key  ',
    POSTHOG_HOST: ' https://eu.i.posthog.com ',
    POSTHOG_AI_PRIVACY_MODE: 'false',
    VITE_POSTHOG_KEY: 'phc_client_key',
  });
  assert.equal(explicit.posthogApiKey, 'phc_server_key');
  assert.equal(explicit.posthogHost, 'https://eu.i.posthog.com');
  assert.equal(explicit.posthogAiPrivacyMode, true);

  const fallback = loadServerConfig({
    VITE_POSTHOG_KEY: 'phc_shared_key',
    VITE_POSTHOG_HOST: 'https://eu.i.posthog.com',
  });
  assert.equal(fallback.posthogApiKey, 'phc_shared_key');
  assert.equal(fallback.posthogHost, 'https://eu.i.posthog.com');
  assert.equal(fallback.posthogHostMismatchWarning, null);
  assert.equal(fallback.posthogAiPrivacyMode, true);
});

test('resolveServerPostHogConfig defaults to EU host, normalizes trailing slashes, and warns on US/EU mismatch', () => {
  assert.equal(DEFAULT_POSTHOG_HOST, 'https://eu.i.posthog.com');
  assert.equal(normalizePostHogHost('  https://eu.i.posthog.com///  '), 'https://eu.i.posthog.com');
  assert.equal(normalizePostHogHost('   '), null);
  assert.equal(
    resolvePostHogHostOrigin('https://eu.i.posthog.com/i/v1/logs?token=secret'),
    'https://eu.i.posthog.com',
  );
  assert.equal(resolvePostHogHostOrigin('not-a-url'), null);
  assert.equal(resolvePostHogHostOrigin(null), null);

  const aligned = resolveServerPostHogConfig({
    POSTHOG_API_KEY: 'phc_eu_key',
    POSTHOG_HOST: 'https://eu.i.posthog.com/',
    VITE_POSTHOG_HOST: 'https://EU.I.POSTHOG.COM',
  });
  assert.equal(aligned.apiKey, 'phc_eu_key');
  assert.equal(aligned.host, 'https://eu.i.posthog.com');
  assert.equal(aligned.hostOrigin, 'https://eu.i.posthog.com');
  assert.equal(aligned.hostMismatchWarning, null);

  const mismatched = resolveServerPostHogConfig({
    POSTHOG_API_KEY: 'phc_eu_key',
    POSTHOG_HOST: 'https://us.i.posthog.com',
    VITE_POSTHOG_HOST: 'https://eu.i.posthog.com',
  });
  assert.equal(mismatched.host, 'https://us.i.posthog.com');
  assert.equal(mismatched.hostOrigin, 'https://us.i.posthog.com');
  assert.match(mismatched.hostMismatchWarning ?? '', /PostHog host mismatch/i);
  assert.match(mismatched.hostMismatchWarning ?? '', /https:\/\/us\.i\.posthog\.com/);
  assert.match(mismatched.hostMismatchWarning ?? '', /https:\/\/eu\.i\.posthog\.com/);
});

test('buildPostHogMonitoringArgs populates trace, session, route, reasoning mode, failover, and enforces privacyMode', () => {
  const minimal = buildPostHogMonitoringArgs(undefined, false);
  assert.deepEqual(minimal, {
    posthogDistinctId: DEFAULT_AI_DISTINCT_ID,
    posthogPrivacyMode: true,
    posthogProperties: { app: 'fm27-command-hub' },
  });

  const full = buildPostHogMonitoringArgs(
    {
      route: ' /api/fm27/tactical-chat ',
      traceId: ' req-123 ',
      sessionId: ' session-456 ',
      distinctId: ' manager-1 ',
      reasoningMode: 'deep_high',
      isFailover: true,
    },
    false,
  );
  assert.deepEqual(full, {
    posthogDistinctId: 'manager-1',
    posthogTraceId: 'req-123',
    posthogPrivacyMode: true,
    posthogProperties: {
      app: 'fm27-command-hub',
      route: '/api/fm27/tactical-chat',
      $ai_session_id: 'session-456',
      reasoning_mode: 'deep_high',
      is_failover: true,
    },
  });
});

test('createAiObservabilityRuntime is a strict no-op when apiKey is unset', async () => {
  let posthogCreated = 0;
  let plainCreated = 0;
  const receivedParams: GenerateContentParameters[] = [];

  const runtime = createAiObservabilityRuntime(
    { apiKey: '   ' },
    {
      createPostHogClient: () => {
        posthogCreated += 1;
        return { shutdown: async () => {} };
      },
      createPlainGeminiClient: () => {
        plainCreated += 1;
        return {
          models: {
            generateContent: async (params) => {
              receivedParams.push(params);
              return { text: '{}' } as GenerateContentResponse;
            },
          },
        };
      },
    },
  );

  assert.equal(runtime.enabled, false);
  const client = runtime.createGeminiClient('gemini-key');
  await client.models.generateContent(
    { model: 'gemini-3.5-flash-lite', contents: 'hello' },
    { route: '/api/fm27/tactical-chat', traceId: 'req-1' },
  );
  await runtime.shutdown();

  assert.equal(posthogCreated, 0);
  assert.equal(plainCreated, 1);
  assert.equal(receivedParams.length, 1);
  assert.equal('posthogTraceId' in receivedParams[0], false);
});

test('createAiObservabilityRuntime wraps Gemini with PostHog monitoring, enforces privacyMode, preserves list(), and flushes cleanly', async () => {
  const posthogCreations: Array<{ apiKey: string; host: string; privacyMode?: boolean }> = [];
  const observedCalls: Array<GenerateContentParameters & PostHogMonitoringArgs> = [];
  let shutdownCalls = 0;
  let listCalls = 0;

  const runtime = createAiObservabilityRuntime(
    {
      apiKey: 'phc_test_key',
      host: 'https://eu.i.posthog.com',
      privacyMode: false,
    },
    {
      createPostHogClient: (apiKey, host, options) => {
        posthogCreations.push({ apiKey, host, privacyMode: options?.privacyMode });
        return {
          shutdown: async () => {
            shutdownCalls += 1;
          },
        };
      },
      createPostHogGeminiClient: () => ({
        models: {
          generateContent: async (params) => {
            observedCalls.push(params);
            return { text: '{"ok":true}' } as GenerateContentResponse;
          },
        },
      }),
      createPlainGeminiClient: () => ({
        models: {
          generateContent: async () => ({ text: '{}' }) as GenerateContentResponse,
          list: async () => {
            listCalls += 1;
            return { models: [{ name: 'models/gemini-3.6-flash' }] };
          },
        },
      }),
    },
  );

  assert.equal(runtime.enabled, true);
  assert.equal(runtime.host, 'https://eu.i.posthog.com');
  assert.equal(runtime.privacyMode, true);
  // Lazy: PostHog client is not created until a Gemini client is requested
  assert.equal(posthogCreations.length, 0);

  const clientA = runtime.createGeminiClient('gemini-key');
  const clientB = runtime.createGeminiClient('gemini-key');
  assert.equal(posthogCreations.length, 1);
  assert.deepEqual(posthogCreations[0], {
    apiKey: 'phc_test_key',
    host: 'https://eu.i.posthog.com',
    privacyMode: true,
  });

  await clientA.models.generateContent(
    { model: 'gemini-3.6-flash', contents: 'audit tactic' },
    {
      route: '/api/fm27/tactical-chat',
      traceId: 'trace-abc',
      reasoningMode: 'deep_high',
      isFailover: false,
    },
  );

  assert.equal(observedCalls.length, 1);
  assert.equal(observedCalls[0].model, 'gemini-3.6-flash');
  assert.equal(observedCalls[0].posthogTraceId, 'trace-abc');
  assert.equal(observedCalls[0].posthogDistinctId, DEFAULT_AI_DISTINCT_ID);
  assert.equal(observedCalls[0].posthogPrivacyMode, true);
  assert.deepEqual(observedCalls[0].posthogProperties, {
    app: 'fm27-command-hub',
    route: '/api/fm27/tactical-chat',
    reasoning_mode: 'deep_high',
    is_failover: false,
  });

  const listResult = await clientB.models.list?.();
  assert.equal(listCalls, 1);
  assert.deepEqual(listResult, { models: [{ name: 'models/gemini-3.6-flash' }] });

  // Second list call reuses lazy plain client
  await clientB.models.list?.();
  assert.equal(listCalls, 2);

  // Shutdown is idempotent
  await runtime.shutdown();
  await runtime.shutdown();
  assert.equal(shutdownCalls, 1);
});

test('createAiObservabilityRuntime tolerates shutdown errors and missing plain list()', async () => {
  const runtime = createAiObservabilityRuntime(
    { apiKey: 'phc_test_key' },
    {
      createPostHogClient: () => ({
        shutdown: async () => {
          throw new Error('network unreachable');
        },
      }),
      createPostHogGeminiClient: () => ({
        models: {
          generateContent: async () => ({ text: '{}' }) as GenerateContentResponse,
        },
      }),
      createPlainGeminiClient: () => ({
        models: {
          generateContent: async () => ({ text: '{}' }) as GenerateContentResponse,
        },
      }),
    },
  );

  const client = runtime.createGeminiClient('gemini-key');
  const listResult = await client.models.list?.();
  assert.deepEqual(listResult, { models: [] });
  await assert.doesNotReject(() => runtime.shutdown());
});

test('GeminiService forwards trace context to PostHog observability and flushes on shutdown', async () => {
  const observedCalls: Array<GenerateContentParameters & PostHogMonitoringArgs> = [];
  let shutdownCalled = false;

  const observability = createAiObservabilityRuntime(
    { apiKey: 'phc_live_key' },
    {
      createPostHogClient: () => ({
        shutdown: async () => {
          shutdownCalled = true;
        },
      }),
      createPostHogGeminiClient: () => ({
        models: {
          generateContent: async (params) => {
            observedCalls.push(params);
            return { text: '{"analysisMarkdown":"OK"}' } as GenerateContentResponse;
          },
        },
      }),
    },
  );

  const service = new GeminiService({
    config: loadServerConfig({ GEMINI_API_KEY: 'test-gemini-key' }),
    observability,
  });

  assert.equal(service.isAiObservabilityEnabled(), true);

  await service.generateContent(
    { contents: 'Match debrief prompt' },
    {
      reasoningMode: 'fast_lite',
      trace: {
        route: '/api/fm27/match-debrief',
        traceId: 'req-debrief-42',
      },
    },
  );

  assert.equal(observedCalls.length, 1);
  assert.equal(observedCalls[0].posthogTraceId, 'req-debrief-42');
  assert.equal(observedCalls[0].posthogPrivacyMode, true);
  assert.equal(typeof observedCalls[0].posthogProperties?.$ai_session_id, 'string');
  assert.ok(String(observedCalls[0].posthogProperties?.$ai_session_id).length > 0);
  assert.equal(observedCalls[0].posthogProperties?.app, 'fm27-command-hub');
  assert.equal(observedCalls[0].posthogProperties?.route, '/api/fm27/match-debrief');
  assert.equal(observedCalls[0].posthogProperties?.reasoning_mode, 'fast_lite');
  assert.equal(observedCalls[0].posthogProperties?.is_failover, false);

  // Mints a fallback traceId when caller does not supply one, while reusing the same $ai_session_id
  await service.generateContent({ contents: 'Second turn' }, { reasoningMode: 'fast_lite' });
  assert.equal(observedCalls.length, 2);
  assert.equal(typeof observedCalls[1].posthogTraceId, 'string');
  assert.ok(String(observedCalls[1].posthogTraceId).length > 0);
  assert.equal(
    observedCalls[1].posthogProperties?.$ai_session_id,
    observedCalls[0].posthogProperties?.$ai_session_id,
  );

  await service.shutdown();
  assert.equal(shutdownCalled, true);
});

test('R586: default createPlainClient, createPostHog, and createObservedGemini factories wire cleanly without network calls', async () => {
  const originalFetch = globalThis.fetch;
  const fetchUrls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    fetchUrls.push(url);
    return new Response(JSON.stringify({ candidates: [], models: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    // 1. Default createPlainClient (apiKey unset -> disabled observability)
    const plainRuntime = createAiObservabilityRuntime({ apiKey: null });
    assert.equal(plainRuntime.enabled, false);
    const plainClient = plainRuntime.createGeminiClient('test-plain-gemini-key');
    assert.equal(typeof plainClient.models.generateContent, 'function');
    assert.equal(typeof plainClient.models.list, 'function');

    await plainClient.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: 'offline ping',
    });
    await plainClient.models.list?.();
    await plainRuntime.shutdown();

    // 2. Default createPostHog + createObservedGemini (apiKey set, no mock deps)
    const observedRuntime = createAiObservabilityRuntime({
      apiKey: 'phc_default_factory_test_key',
      host: 'https://eu.i.posthog.com',
    });
    assert.equal(observedRuntime.enabled, true);
    assert.equal(observedRuntime.privacyMode, true);
    const observedClient = observedRuntime.createGeminiClient('test-observed-gemini-key');
    assert.equal(typeof observedClient.models.generateContent, 'function');
    assert.equal(typeof observedClient.models.list, 'function');

    // Shut down immediately so PostHog flush timers are cleared and Node exits cleanly
    await observedRuntime.shutdown();
    assert.ok(fetchUrls.length >= 2, 'Expected stubbed fetch to intercept Gemini calls');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R674: isTelemetryOptOutRequest and extractValidatedSessionId validate headers safely', () => {
  assert.equal(isTelemetryOptOutRequest(undefined), false);
  assert.equal(isTelemetryOptOutRequest({}), false);
  assert.equal(isTelemetryOptOutRequest({ [TELEMETRY_OPT_OUT_HEADER]: '1' }), true);
  assert.equal(isTelemetryOptOutRequest({ 'X-FM27-Telemetry-Opt-Out': 'TRUE' }), true);
  assert.equal(isTelemetryOptOutRequest({ 'sec-gpc': '1' }), true);
  assert.equal(isTelemetryOptOutRequest({ 'Sec-GPC': ['1'] }), true);
  assert.equal(isTelemetryOptOutRequest({ dnt: '1' }), true);
  assert.equal(isTelemetryOptOutRequest({ dnt: '0', 'sec-gpc': '0' }), false);

  assert.equal(extractValidatedSessionId(undefined), undefined);
  assert.equal(
    extractValidatedSessionId({ [TELEMETRY_SESSION_HEADER]: '  tab_session-0192  ' }),
    'tab_session-0192',
  );
  assert.equal(extractValidatedSessionId({ [TELEMETRY_SESSION_HEADER]: 'abc' }), undefined);
  assert.equal(
    extractValidatedSessionId({ [TELEMETRY_SESSION_HEADER]: 'user@example.com' }),
    undefined,
  );
  assert.equal(
    extractValidatedSessionId({ [TELEMETRY_SESSION_HEADER]: 'has spaces here' }),
    undefined,
  );
  assert.equal(
    extractValidatedSessionId({ [TELEMETRY_SESSION_HEADER]: 'a'.repeat(65) }),
    undefined,
  );
});

test('R674: optOut: true routes generateContent to plain Gemini client with zero PostHog monitoring calls and preserves tab sessionId when opted in', async () => {
  const observedCalls: Array<GenerateContentParameters & PostHogMonitoringArgs> = [];
  const plainCalls: GenerateContentParameters[] = [];

  const observability = createAiObservabilityRuntime(
    { apiKey: 'phc_live_key' },
    {
      createPostHogClient: () => ({ shutdown: async () => {} }),
      createPostHogGeminiClient: () => ({
        models: {
          generateContent: async (params) => {
            observedCalls.push(params);
            return { text: '{"analysisMarkdown":"observed"}' } as GenerateContentResponse;
          },
        },
      }),
      createPlainGeminiClient: () => ({
        models: {
          generateContent: async (params) => {
            plainCalls.push(params);
            return { text: '{"analysisMarkdown":"plain"}' } as GenerateContentResponse;
          },
        },
      }),
    },
  );

  const service = new GeminiService({
    config: loadServerConfig({ GEMINI_API_KEY: 'test-gemini-key' }),
    observability,
  });

  // 1. Opted-out call bypasses PostHog wrapper completely
  const optedOutResult = await service.generateContent(
    { contents: 'Private tactical prompt' },
    {
      reasoningMode: 'fast_lite',
      trace: {
        route: '/api/fm27/tactical-chat',
        traceId: 'req-opt-out-1',
        sessionId: 'should-not-be-sent',
        optOut: true,
      },
    },
  );
  assert.equal(optedOutResult.text, '{"analysisMarkdown":"plain"}');
  assert.equal(plainCalls.length, 1);
  assert.equal(observedCalls.length, 0);
  assert.equal('posthogTraceId' in plainCalls[0], false);

  // 2. Opted-in calls correlate by caller-supplied tab sessionId with privacyMode enforced
  await service.generateContent(
    { contents: 'Tab A turn 1' },
    {
      reasoningMode: 'fast_lite',
      trace: {
        route: '/api/fm27/tactical-chat',
        traceId: 'req-tab-a-1',
        sessionId: 'tab-session-alpha',
        optOut: false,
      },
    },
  );
  await service.generateContent(
    { contents: 'Tab B turn 1' },
    {
      reasoningMode: 'fast_lite',
      trace: {
        route: '/api/fm27/match-debrief',
        traceId: 'req-tab-b-1',
        sessionId: 'tab-session-beta',
        optOut: false,
      },
    },
  );

  assert.equal(plainCalls.length, 1);
  assert.equal(observedCalls.length, 2);
  assert.equal(observedCalls[0].posthogDistinctId, DEFAULT_AI_DISTINCT_ID);
  assert.equal(observedCalls[0].posthogPrivacyMode, true);
  assert.equal(observedCalls[0].posthogProperties?.$ai_session_id, 'tab-session-alpha');
  assert.equal(observedCalls[1].posthogProperties?.$ai_session_id, 'tab-session-beta');

  await service.shutdown();
});

test('R796: buildPostHogMonitoringArgs, createAiObservabilityRuntime, and GeminiService attach normalized app_version and omit when absent', async () => {
  // 1. buildPostHogMonitoringArgs normalizes 40-hex commit SHAs to 12-char lowercase and omits blank/unset values
  const fromDefault = buildPostHogMonitoringArgs(
    { route: '/api/fm27/tactical-chat' },
    false,
    '8BC6674E34F13F315CCF20000A335B7B41002E1F',
  );
  assert.equal(fromDefault.posthogPrivacyMode, true);
  assert.equal(fromDefault.posthogProperties?.app_version, '8bc6674e34f1');

  const fromTraceOverride = buildPostHogMonitoringArgs(
    { appVersion: '  v1.2.3  ' },
    true,
    '8bc6674e34f13f315ccf20000a335b7b41002e1f',
  );
  assert.equal(fromTraceOverride.posthogProperties?.app_version, 'v1.2.3');

  const omitted = buildPostHogMonitoringArgs({ route: '/api/fm27/tactical-chat' }, true, '   ');
  assert.equal('app_version' in (omitted.posthogProperties ?? {}), false);

  // 2. createAiObservabilityRuntime attaches normalized appVersion from config
  const runtimeCalls: Array<GenerateContentParameters & PostHogMonitoringArgs> = [];
  const runtime = createAiObservabilityRuntime(
    {
      apiKey: 'phc_version_key',
      appVersion: 'ABCDEF1234567890abcdef1234567890abcdef12',
    },
    {
      createPostHogClient: () => ({ shutdown: async () => {} }),
      createPostHogGeminiClient: () => ({
        models: {
          generateContent: async (params) => {
            runtimeCalls.push(params);
            return { text: '{"ok":true}' } as GenerateContentResponse;
          },
        },
      }),
    },
  );
  const client = runtime.createGeminiClient('gemini-key');
  await client.models.generateContent(
    { model: 'gemini-3.5-flash-lite', contents: 'hello' },
    { route: '/api/fm27/tactical-chat' },
  );
  assert.equal(runtimeCalls.length, 1);
  assert.equal(runtimeCalls[0].posthogPrivacyMode, true);
  assert.equal(runtimeCalls[0].posthogProperties?.app_version, 'abcdef123456');
  await runtime.shutdown();

  // 3. GeminiService forwards this.config.sentryRelease into createAiObservabilityRuntime while preserving posthogPrivacyMode: true
  const serviceCalls: Array<GenerateContentParameters & PostHogMonitoringArgs> = [];
  const serviceWithRelease = new GeminiService({
    config: loadServerConfig({
      GEMINI_API_KEY: 'test-gemini-key',
      POSTHOG_API_KEY: 'phc_service_key',
      POSTHOG_AI_PRIVACY_MODE: 'false',
      RENDER_GIT_COMMIT: '1234567890ABCDEF1234567890abcdef12345678',
    }),
    aiObservabilityDeps: {
      createPostHogClient: () => ({ shutdown: async () => {} }),
      createPostHogGeminiClient: () => ({
        models: {
          generateContent: async (params) => {
            serviceCalls.push(params);
            return { text: '{"analysisMarkdown":"OK"}' } as GenerateContentResponse;
          },
        },
      }),
    },
  });

  await serviceWithRelease.generateContent(
    { contents: 'Release tagging test' },
    { reasoningMode: 'fast_lite', trace: { route: '/api/fm27/tactical-chat' } },
  );
  assert.equal(serviceCalls.length, 1);
  assert.equal(serviceCalls[0].posthogPrivacyMode, true);
  assert.equal(serviceCalls[0].posthogProperties?.app_version, '1234567890ab');
  await serviceWithRelease.shutdown();

  // 4. GeminiService omits app_version when no sentryRelease env var is configured
  const serviceNoReleaseCalls: Array<GenerateContentParameters & PostHogMonitoringArgs> = [];
  const serviceWithoutRelease = new GeminiService({
    config: loadServerConfig({
      GEMINI_API_KEY: 'test-gemini-key',
      POSTHOG_API_KEY: 'phc_service_key',
    }),
    aiObservabilityDeps: {
      createPostHogClient: () => ({ shutdown: async () => {} }),
      createPostHogGeminiClient: () => ({
        models: {
          generateContent: async (params) => {
            serviceNoReleaseCalls.push(params);
            return { text: '{"analysisMarkdown":"OK"}' } as GenerateContentResponse;
          },
        },
      }),
    },
  });

  await serviceWithoutRelease.generateContent(
    { contents: 'No release tagging test' },
    { reasoningMode: 'fast_lite', trace: { route: '/api/fm27/tactical-chat' } },
  );
  assert.equal(serviceNoReleaseCalls.length, 1);
  assert.equal(serviceNoReleaseCalls[0].posthogPrivacyMode, true);
  assert.equal('app_version' in (serviceNoReleaseCalls[0].posthogProperties ?? {}), false);
  await serviceWithoutRelease.shutdown();
});
