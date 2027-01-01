import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDeferred, flushMicrotasks } from '../src/testUtils/asyncSync.ts';
import { measureAsyncWithGuardrail } from '../src/testUtils/timingGuardrail.ts';
import { loadServerConfig } from './config.ts';
import {
  configurePostHogLogsForTests,
  resetPostHogLogsForTests,
  type PostHogLogRecord,
} from './posthogLogs.ts';
import {
  AnalystAbortedError,
  AnalystOverloadError,
  AnalystTimeoutError,
  DEEP_MODEL_ID,
  EMERGENCY_LITE_MODEL_ID,
  EMERGENCY_OVERLOAD_MODEL_ID,
  FAST_MODEL_ID,
  GeminiService,
  MODEL_DISCOVERY_TTL_MS,
  buildOverloadErrorFromCause,
  createGeminiClient,
  extractSafeUpstreamError,
  formatFriendlyGeminiError,
  isHardDailyQuotaError,
  isNotFoundError,
  isQuotaRateLimitError,
  isRetiredGeminiModel,
  isTransientOverloadError,
  isTransientUpstreamTimeoutError,
  resolveThinkingConfig,
} from './geminiService.ts';

describe('server/config', () => {
  it('reads GEMINI_API_KEY strictly with zero VITE_GEMINI_API_KEY fallback', () => {
    const cfg = loadServerConfig({
      VITE_GEMINI_API_KEY: 'should-never-be-used',
    } as NodeJS.ProcessEnv);

    assert.equal(cfg.geminiApiKey, '');
    assert.equal(cfg.geminiModelOverride, null);
    assert.equal(cfg.geminiFastModelOverride, 'gemini-3.5-flash-lite');
    assert.equal(cfg.fallbackModel, 'gemini-3.5-flash-lite');
    assert.deepEqual(cfg.preferredModels, ['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
    assert.equal(cfg.aiTimeoutMs, 45_000);
    assert.equal(cfg.deepAiTimeoutMs, 60_000);
  });

  it('respects GEMINI_API_KEY and optional GEMINI_MODEL override', () => {
    const cfg = loadServerConfig({
      GEMINI_API_KEY: 'server-secret-key',
      GEMINI_MODEL: 'gemini-3.6-flash',
      GEMINI_FAST_MODEL: 'gemini-3.5-flash-lite-preview',
    } as NodeJS.ProcessEnv);

    assert.equal(cfg.geminiApiKey, 'server-secret-key');
    assert.equal(cfg.geminiModelOverride, 'gemini-3.6-flash');
    assert.equal(cfg.geminiFastModelOverride, 'gemini-3.5-flash-lite-preview');
  });

  it('binds dev server to port 3000 even when container PORT collides with NGINX_PORT=8080', () => {
    const devCfg = loadServerConfig({
      NODE_ENV: 'development',
      PORT: '8080',
      NGINX_PORT: '8080',
      DEFAULT_APP_PORT: '3000',
    } as NodeJS.ProcessEnv);
    assert.equal(devCfg.port, 3000);

    const prodCfg = loadServerConfig({
      NODE_ENV: 'production',
      PORT: '8080',
    } as NodeJS.ProcessEnv);
    assert.equal(prodCfg.port, 8080);
  });

  it('parses TRUST_PROXY opt-in safely with false default', () => {
    assert.equal(loadServerConfig({} as NodeJS.ProcessEnv).trustProxy, false);
    assert.equal(loadServerConfig({ TRUST_PROXY: '   ' } as NodeJS.ProcessEnv).trustProxy, false);
    assert.equal(loadServerConfig({ TRUST_PROXY: 'false' } as NodeJS.ProcessEnv).trustProxy, false);
    assert.equal(loadServerConfig({ TRUST_PROXY: 'FALSE' } as NodeJS.ProcessEnv).trustProxy, false);
    assert.equal(loadServerConfig({ TRUST_PROXY: '-1' } as NodeJS.ProcessEnv).trustProxy, false);
    assert.equal(loadServerConfig({ TRUST_PROXY: 'true' } as NodeJS.ProcessEnv).trustProxy, true);
    assert.equal(loadServerConfig({ TRUST_PROXY: '0' } as NodeJS.ProcessEnv).trustProxy, 0);
    assert.equal(loadServerConfig({ TRUST_PROXY: '1' } as NodeJS.ProcessEnv).trustProxy, 1);
    assert.equal(loadServerConfig({ TRUST_PROXY: '2' } as NodeJS.ProcessEnv).trustProxy, 2);
    assert.equal(
      loadServerConfig({ TRUST_PROXY: 'loopback' } as NodeJS.ProcessEnv).trustProxy,
      'loopback',
    );
    assert.equal(
      loadServerConfig({ TRUST_PROXY: 'loopback, 10.0.0.0/8' } as NodeJS.ProcessEnv).trustProxy,
      'loopback, 10.0.0.0/8',
    );
  });
});

describe('server/geminiService', () => {
  it('filters out retired gemini-1.*, gemini-2.0, and gemini-2.5 prefixes without blocking gemini-3.6/3.8', () => {
    assert.equal(isRetiredGeminiModel('gemini-1.0-pro'), true);
    assert.equal(isRetiredGeminiModel('gemini-1.5-pro'), true);
    assert.equal(isRetiredGeminiModel('models/gemini-2.0-flash'), true);
    assert.equal(isRetiredGeminiModel('gemini-2.5-flash'), true);
    assert.equal(isRetiredGeminiModel('gemini-2.5-pro'), true);
    assert.equal(isRetiredGeminiModel('gemini-3.5-flash-lite'), false);
    assert.equal(isRetiredGeminiModel('gemini-3.6-flash'), false);
    assert.equal(isRetiredGeminiModel('gemini-3.8-flash'), false);
  });

  it('caches discovered models for 5 minutes and refreshes after TTL expires', async () => {
    let currentTime = 1_000_000;
    let listCallCount = 0;

    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => currentTime,
      clientFactory: () => ({
        models: {
          list: async () => {
            listCallCount += 1;
            return {
              models: [
                { name: 'models/gemini-1.5-flash' },
                { name: 'models/gemini-2.0-flash' },
                { name: 'models/gemini-2.5-pro' },
                { name: 'models/gemini-3.5-flash-lite' },
                { name: 'models/gemini-3.6-flash' },
              ],
            };
          },
          generateContent: (async () => ({ text: '{}' })) as never,
        },
      }),
    });

    const first = await service.discoverModels();
    assert.deepEqual(first, ['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
    assert.equal(listCallCount, 1);

    // Within 5-minute TTL -> served from cache
    currentTime += MODEL_DISCOVERY_TTL_MS - 1_000;
    const cached = await service.discoverModels();
    assert.deepEqual(cached, ['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
    assert.equal(listCallCount, 1);

    // Past 5-minute TTL -> re-fetched
    currentTime += 2_000;
    await service.discoverModels();
    assert.equal(listCallCount, 2);
  });

  it('respects Fast (gemini-3.5-flash-lite) vs. Deep (gemini-3.6-flash) client preference', async () => {
    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          list: async () => ({
            models: [{ name: 'models/gemini-3.5-flash-lite' }, { name: 'models/gemini-3.6-flash' }],
          }),
          generateContent: (async () => ({ text: '{}' })) as never,
        },
      }),
    });

    const fastModel = await service.resolveModel({ reasoningMode: 'fast_lite' });
    const deepModel = await service.resolveModel({ reasoningMode: 'deep_high' });
    const maxModel = await service.resolveModel({ reasoningMode: 'max_xhigh' });

    assert.equal(fastModel, FAST_MODEL_ID);
    assert.equal(deepModel, DEEP_MODEL_ID);
    assert.equal(maxModel, DEEP_MODEL_ID);
  });

  it('performs a single automatic 404 retry fallback to gemini-3.5-flash-lite', async () => {
    const calledModels: string[] = [];

    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          list: async () => ({
            models: [{ name: 'models/gemini-3.6-flash' }],
          }),
          generateContent: (async (req: { model: string }) => {
            calledModels.push(req.model);
            if (req.model === 'gemini-3.6-flash') {
              const err = new Error('404 NOT_FOUND: model not found');
              (err as { status?: number }).status = 404;
              throw err;
            }
            return { text: '{"ok":true}' };
          }) as never,
        },
      }),
    });

    const res = await service.generateContent(
      { contents: 'Hello' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res.text, '{"ok":true}');
    assert.deepEqual(calledModels, ['gemini-3.6-flash', 'gemini-3.5-flash-lite']);
  });

  it('throws AnalystTimeoutError when request exceeds timeoutMs', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const hang = createDeferred<void>();
    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          list: async () => ({ models: [{ name: 'models/gemini-3.5-flash-lite' }] }),
          generateContent: (async () => {
            await hang.promise;
            return { text: '{}' };
          }) as never,
        },
      }),
    });

    const pending = assert.rejects(
      () =>
        service.generateContent(
          { contents: 'Slow call' },
          { reasoningMode: 'fast_lite', timeoutMs: 600 },
        ),
      AnalystTimeoutError,
    );
    await flushMicrotasks(6);
    t.mock.timers.tick(650);
    await pending;
  });

  it('retries 503/429 up to 2 times with 1.5s/3s backoff and fails over between gemini-3.6-flash and gemini-3.5-flash-lite', async () => {
    const calledModels: string[] = [];
    const sleepDelays: number[] = [];
    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async (ms: number) => {
        sleepDelays.push(ms);
      },
      clientFactory: () => ({
        models: {
          list: async () => ({
            models: [{ name: 'models/gemini-3.6-flash' }, { name: 'models/gemini-3.5-flash-lite' }],
          }),
          generateContent: (async (params: { model: string }) => {
            calledModels.push(params.model);
            if (params.model === 'gemini-3.6-flash') {
              const err = new Error(
                '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}',
              ) as Error & { status?: number };
              err.status = 503;
              throw err;
            }
            return { text: '{"ok":true,"failover":true}' };
          }) as never,
        },
      }),
    });

    const res = await service.generateContent(
      { contents: 'Tactical check' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res.text, '{"ok":true,"failover":true}');
    assert.deepEqual(calledModels, [
      'gemini-3.6-flash',
      'gemini-3.6-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
    ]);
    assert.deepEqual(sleepDelays, [1500, 3000]);
  });

  it('automatically fails over to gemini-3.5-flash-lite when Deep Analyst times out with remaining budget', async () => {
    const calledModels: string[] = [];
    let fakeNow = 10_000;

    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      clientFactory: () => ({
        models: {
          list: async () => ({
            models: [{ name: 'models/gemini-3.6-flash' }, { name: 'models/gemini-3.5-flash-lite' }],
          }),
          generateContent: (async (params: { model: string }) => {
            calledModels.push(params.model);
            if (params.model === 'gemini-3.6-flash') {
              fakeNow += 40_000;
              const err = new Error('The operation was aborted due to timeout');
              err.name = 'TimeoutError';
              throw err;
            }
            return { text: '{"ok":true,"timeoutFailover":true}' };
          }) as never,
        },
      }),
    });

    const res = await service.generateContent(
      { contents: 'Squad & Wage Audit' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res.text, '{"ok":true,"timeoutFailover":true}');
    assert.deepEqual(calledModels, ['gemini-3.6-flash', 'gemini-3.5-flash-lite']);
  });

  it('resolves latency-safe thinkingConfig levels for fast_lite, deep_high, max_xhigh, and failover', async () => {
    const { resolveThinkingConfig } = await import('./geminiService.ts');
    const { ThinkingLevel } = await import('@google/genai');

    assert.deepEqual(resolveThinkingConfig('gemini-3.5-flash-lite', 'fast_lite'), {
      thinkingLevel: ThinkingLevel.MINIMAL,
    });
    assert.deepEqual(resolveThinkingConfig('gemini-3.6-flash', 'deep_high'), {
      thinkingLevel: ThinkingLevel.LOW,
    });
    assert.deepEqual(resolveThinkingConfig('gemini-3.6-flash', 'max_xhigh'), {
      thinkingLevel: ThinkingLevel.MEDIUM,
    });
    assert.deepEqual(resolveThinkingConfig('gemini-3.5-flash-lite', 'deep_high', true), {
      thinkingLevel: ThinkingLevel.MINIMAL,
    });
    // Models that do not support MINIMAL safely use LOW on fast/failover
    assert.deepEqual(resolveThinkingConfig('gemini-3.8-flash', 'fast_lite'), {
      thinkingLevel: ThinkingLevel.LOW,
    });
    assert.equal(resolveThinkingConfig('gemini-2.5-flash', 'deep_high'), undefined);
  });

  it('passes mode-appropriate thinkingConfig, skips redundant models.list(), and drops failover to MINIMAL', async () => {
    const { ThinkingLevel } = await import('@google/genai');
    let listCalls = 0;
    const seenConfigs: Array<{ model: string; thinkingLevel?: string }> = [];
    let fakeNow = 10_000;

    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      clientFactory: () => ({
        models: {
          list: async () => {
            listCalls += 1;
            return { models: [] };
          },
          generateContent: (async (params: {
            model: string;
            config?: { thinkingConfig?: { thinkingLevel?: string } };
          }) => {
            seenConfigs.push({
              model: params.model,
              thinkingLevel: params.config?.thinkingConfig?.thinkingLevel,
            });
            if (params.model === 'gemini-3.6-flash') {
              fakeNow += 40_000;
              const err = new Error('The operation was aborted due to timeout');
              err.name = 'TimeoutError';
              throw err;
            }
            return { text: '{"ok":true}' };
          }) as never,
        },
      }),
    });

    const res = await service.generateContent(
      { contents: 'Pre-Match Plan' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res.text, '{"ok":true}');
    assert.equal(listCalls, 0, 'explicit reasoningMode should not block on models.list()');
    assert.deepEqual(seenConfigs, [
      { model: 'gemini-3.6-flash', thinkingLevel: ThinkingLevel.LOW },
      { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
    ]);
  });

  it('cascades to gemini-3.8-flash when both gemini-3.6-flash and gemini-3.5-flash-lite return 503 overload', async () => {
    const { ThinkingLevel } = await import('@google/genai');
    const seenCalls: Array<{ model: string; thinkingLevel?: string }> = [];

    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: {
            model: string;
            config?: { thinkingConfig?: { thinkingLevel?: string } };
          }) => {
            seenCalls.push({
              model: params.model,
              thinkingLevel: params.config?.thinkingConfig?.thinkingLevel,
            });
            if (params.model === 'gemini-3.6-flash' || params.model === 'gemini-3.5-flash-lite') {
              const err = new Error('503 UNAVAILABLE: high demand') as Error & {
                status?: number;
              };
              err.status = 503;
              throw err;
            }
            return { text: '{"ok":true,"emergencyFailover":true}' };
          }) as never,
        },
      }),
    });

    const res = await service.generateContent(
      { contents: 'Squad & Wage Audit' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res.text, '{"ok":true,"emergencyFailover":true}');
    assert.deepEqual(
      seenCalls.map((c) => c.model),
      [
        'gemini-3.6-flash',
        'gemini-3.6-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash',
      ],
    );
    assert.equal(seenCalls[seenCalls.length - 1].thinkingLevel, ThinkingLevel.LOW);
  });

  it('fast-skips hard daily quota 429 without hammering, cascades to gemini-3.1-flash-lite, and records sanitized lastUpstreamFailure', async () => {
    const calledModels: string[] = [];
    let sleepCalls = 0;

    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {
        sleepCalls += 1;
      },
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            calledModels.push(params.model);
            if (params.model === 'gemini-3.1-flash-lite') {
              return { text: '{"ok":true,"tier4":true}' };
            }
            const err = new Error(
              '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"You exceeded your current quota (GenerateRequestsPerDayPerProjectPerModel-FreeTier)."}}',
            ) as Error & { status?: number };
            err.status = 429;
            throw err;
          }) as never,
        },
      }),
    });

    const res = await service.generateContent(
      { contents: 'Squad & Wage Audit' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res.text, '{"ok":true,"tier4":true}');
    assert.equal(sleepCalls, 0, 'hard daily quota should immediately cascade without retry sleeps');
    assert.deepEqual(calledModels, [
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-3.1-flash-lite',
    ]);
    // Cleared on success
    assert.equal(service.getLastUpstreamFailure(), null);

    // When all 4 tiers return 429 quota, throw AnalystOverloadError with status 429 and record safe diagnostic
    const exhaustedService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async () => {
            const err = new Error(
              '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"You exceeded your current quota (PerDay). See https://ai.google.dev/quota AIzaSyFAKEKEY123456"}}',
            ) as Error & { status?: number };
            err.status = 429;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () =>
        exhaustedService.generateContent(
          { contents: 'Squad & Wage Audit' },
          { reasoningMode: 'deep_high' },
        ),
      (err: unknown) => {
        const e = err as { name?: string; status?: number; message?: string };
        return (
          e?.name === 'AnalystOverloadError' && e?.status === 429 && /quota/i.test(e?.message || '')
        );
      },
    );
    const diag = exhaustedService.getLastUpstreamFailure();
    assert.ok(diag);
    assert.equal(diag.status, 429);
    assert.equal(diag.code, 'RESOURCE_EXHAUSTED');
    assert.doesNotMatch(diag.reason, /AIzaSy|https?:\/\//);
  });

  it('formats friendly Gemini errors and classifies overload, quota, not-found, and safe upstream causes', () => {
    const timeoutErr = new AnalystTimeoutError(45_000);
    assert.equal(formatFriendlyGeminiError(timeoutErr), timeoutErr.message);

    const overloadErr = buildOverloadErrorFromCause({ status: 503 });
    assert.equal(overloadErr.status, 503);
    assert.equal(formatFriendlyGeminiError(overloadErr), overloadErr.message);

    const quotaOverload = buildOverloadErrorFromCause({ code: 429 });
    assert.equal(quotaOverload.status, 429);
    assert.match(quotaOverload.message, /quota/i);

    assert.match(formatFriendlyGeminiError({ status: 429 }), /rate limit or daily quota/i);
    assert.match(
      formatFriendlyGeminiError({ status: 503 }),
      /temporarily busy due to high demand/i,
    );
    assert.equal(
      formatFriendlyGeminiError(
        new Error('Bad prompt at https://example.com/secret AIzaSyABCDEFGHIJKLMN'),
      ),
      'Bad prompt at [REDACTED]',
    );
    assert.equal(
      formatFriendlyGeminiError(''),
      'The Tactical Analyst encountered an unexpected error. Please try again.',
    );
    assert.equal(
      formatFriendlyGeminiError(null),
      'The Tactical Analyst encountered an unexpected error. Please try again.',
    );

    // Classifier & extractor edge cases
    assert.equal(isNotFoundError(null), false);
    assert.equal(isNotFoundError('404 NOT_FOUND'), true);
    assert.equal(isQuotaRateLimitError(null), false);
    assert.equal(isQuotaRateLimitError(new AnalystOverloadError('quota', 429)), true);
    assert.equal(isQuotaRateLimitError(new AnalystOverloadError('busy', 503)), false);
    assert.equal(isQuotaRateLimitError({ code: 429 }), true);
    assert.equal(isHardDailyQuotaError(null), false);
    assert.equal(isHardDailyQuotaError(new Error('429 rate limit')), false);
    assert.equal(isHardDailyQuotaError(new Error('429 PerDay quota')), true);
    assert.equal(isTransientOverloadError(null), false);
    assert.equal(isTransientOverloadError(new AnalystOverloadError()), true);
    assert.equal(isTransientOverloadError({ code: 503 }), true);

    const malformedJsonErr = extractSafeUpstreamError({
      code: 502,
      message: '{not-valid-json',
    });
    assert.equal(malformedJsonErr.status, 502);
    assert.equal(malformedJsonErr.reason, '[object Object]');

    const badJsonErrorInstance = extractSafeUpstreamError(new Error('{not-valid-json'));
    assert.equal(badJsonErrorInstance.reason, '{not-valid-json');

    const stringCodeErr = extractSafeUpstreamError({ code: 'INTERNAL' });
    assert.equal(stringCodeErr.code, 'INTERNAL');
    assert.equal(extractSafeUpstreamError('').reason, 'Unknown upstream error');

    // resolveThinkingConfig edge cases
    assert.equal(resolveThinkingConfig('', 'deep_high'), undefined);
    assert.equal(resolveThinkingConfig('other-model', 'deep_high'), undefined);
    assert.equal(resolveThinkingConfig('gemini-3.6-flash', undefined, false), undefined);
  });

  it('handles missing API key, async-iterable discoverModels, catch fallbacks, and resolveModel fallbacks', async () => {
    let factoryCalled = 0;
    const noKeyService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: '' } as NodeJS.ProcessEnv),
      clientFactory: () => {
        factoryCalled += 1;
        return { models: { generateContent: (async () => ({ text: '{}' })) as never } };
      },
    });
    assert.equal(noKeyService.hasApiKey(), false);
    assert.equal(noKeyService.isAiObservabilityEnabled(), false);
    assert.ok(noKeyService.getConfig());
    await noKeyService.shutdown();

    const noKeyModels = await noKeyService.discoverModels();
    assert.deepEqual(noKeyModels, ['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
    assert.equal(factoryCalled, 0);
    await assert.rejects(
      () => noKeyService.generateContent({ contents: 'hi' }),
      /GEMINI_API_KEY is missing/,
    );

    // AsyncIterable models.list() with retired + duplicate + nameless entries
    const asyncIterService = new GeminiService({
      config: loadServerConfig({
        GEMINI_API_KEY: 'test-key',
        GEMINI_FAST_MODEL: 'gemini-2.0-flash', // retired -> falls back to FAST_MODEL_ID
      } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          list: async () => ({
            async *[Symbol.asyncIterator]() {
              yield { name: undefined };
              yield { name: 'models/gemini-2.5-flash' };
              yield { name: 'models/gemini-3.6-flash' };
              yield { name: 'models/gemini-3.6-flash' };
              yield { name: 'models/gemini-3.8-flash' };
            },
          }),
          generateContent: (async () => ({ text: '{}' })) as never,
        },
      }),
    });
    assert.equal(asyncIterService.getFastModelId(), FAST_MODEL_ID);
    assert.deepEqual(await asyncIterService.discoverModels(), [
      'gemini-3.6-flash',
      'gemini-3.8-flash',
    ]);
    // resolveModel picks explicit active model, ignores retired explicit, and matches discovered preferred
    assert.equal(
      await asyncIterService.resolveModel({ requestedModel: 'models/gemini-3.8-flash' }),
      'gemini-3.8-flash',
    );
    assert.equal(
      await asyncIterService.resolveModel({ requestedModel: 'gemini-2.0-flash' }),
      'gemini-3.6-flash',
    );

    // discoverModels throwing error -> falls back to preferredModels
    const throwingListService = new GeminiService({
      config: loadServerConfig({
        GEMINI_API_KEY: 'test-key',
        GEMINI_MODEL: 'gemini-3.8-flash',
      } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          list: async () => {
            throw new Error('network down');
          },
          generateContent: (async () => ({ text: '{}' })) as never,
        },
      }),
    });
    assert.deepEqual(await throwingListService.discoverModels(true), [
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
    ]);
    assert.equal(await throwingListService.resolveModel(), 'gemini-3.8-flash');

    // Empty discovered list + no preferred match -> fallbackModel
    const fallbackOnlyService = new GeminiService({
      config: {
        ...loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
        preferredModels: ['gemini-9.9-nonexistent'],
      },
      clientFactory: () => ({
        models: {
          list: async () => ({ models: [{ name: 'models/gemini-3.8-flash' }] }),
          generateContent: (async () => ({ text: '{}' })) as never,
        },
      }),
    });
    assert.equal(await fallbackOnlyService.resolveModel(), FAST_MODEL_ID);

    // Observability shutdown path
    let shutdownCalled = false;
    const obsService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      observability: {
        enabled: true,
        host: 'https://us.i.posthog.com',
        privacyMode: false,
        createGeminiClient: () =>
          ({ models: { generateContent: (async () => ({ text: '{}' })) as never } }) as never,
        shutdown: async () => {
          shutdownCalled = true;
        },
      },
    });
    assert.equal(obsService.isAiObservabilityEnabled(), true);
    await obsService.shutdown();
    assert.equal(shutdownCalled, true);
  });

  it('enforces the 500ms remaining-budget guard before calling generateContent', async () => {
    let calls = 0;
    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => 10_000,
      clientFactory: () => ({
        models: {
          generateContent: (async () => {
            calls += 1;
            return { text: '{}' };
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () =>
        service.generateContent(
          { contents: 'Tight budget' },
          { reasoningMode: 'fast_lite', timeoutMs: 500 },
        ),
      AnalystTimeoutError,
    );
    assert.equal(calls, 0);
  });

  it('executes the 3-tier timeout -> fast -> emergency cascade and handles emergency/fast failures', async () => {
    // 1. Deep times out -> Fast 503 -> Emergency (gemini-3.8-flash) succeeds
    const calledModels: string[] = [];
    let fakeNow = 10_000;
    const cascadeService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            calledModels.push(params.model);
            if (params.model === DEEP_MODEL_ID) {
              fakeNow += 40_000;
              const err = new Error('timed out');
              err.name = 'TimeoutError';
              throw err;
            }
            if (params.model === FAST_MODEL_ID) {
              const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
              err.status = 503;
              throw err;
            }
            return { text: '{"ok":true,"tier":"emergency"}' };
          }) as never,
        },
      }),
    });

    const res = await cascadeService.generateContent(
      { contents: 'Match plan' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res.text, '{"ok":true,"tier":"emergency"}');
    assert.deepEqual(calledModels, [
      DEEP_MODEL_ID,
      FAST_MODEL_ID,
      FAST_MODEL_ID,
      EMERGENCY_OVERLOAD_MODEL_ID,
    ]);

    // 2. Deep times out -> Fast 503 -> Emergency 503 -> throws AnalystOverloadError(503)
    fakeNow = 10_000;
    const allFailService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            if (params.model === DEEP_MODEL_ID) {
              fakeNow += 40_000;
              const err = new Error('timed out');
              err.name = 'TimeoutError';
              throw err;
            }
            const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
            err.status = 503;
            throw err;
          }) as never,
        },
      }),
    });
    await assert.rejects(
      () =>
        allFailService.generateContent({ contents: 'Match plan' }, { reasoningMode: 'deep_high' }),
      (err: unknown) => err instanceof AnalystOverloadError && err.status === 503,
    );

    // 3. Deep times out -> Fast 503 -> Emergency non-transient 400 -> rethrows 400
    fakeNow = 10_000;
    const emergencyNonTransient = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            if (params.model === DEEP_MODEL_ID) {
              fakeNow += 40_000;
              const err = new Error('timed out');
              err.name = 'TimeoutError';
              throw err;
            }
            if (params.model === FAST_MODEL_ID) {
              const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
              err.status = 503;
              throw err;
            }
            const err = new Error('400 INVALID_ARGUMENT') as Error & { status?: number };
            err.status = 400;
            throw err;
          }) as never,
        },
      }),
    });
    await assert.rejects(
      () =>
        emergencyNonTransient.generateContent(
          { contents: 'Match plan' },
          { reasoningMode: 'deep_high' },
        ),
      /400 INVALID_ARGUMENT/,
    );

    // 4. Deep times out -> Fast non-transient 400 -> rethrows immediately without calling emergency
    fakeNow = 10_000;
    const fastNonTransientCalls: string[] = [];
    const fastNonTransient = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            fastNonTransientCalls.push(params.model);
            if (params.model === DEEP_MODEL_ID) {
              fakeNow += 40_000;
              const err = new Error('timed out');
              err.name = 'TimeoutError';
              throw err;
            }
            const err = new Error('400 BAD_REQUEST') as Error & { status?: number };
            err.status = 400;
            throw err;
          }) as never,
        },
      }),
    });
    await assert.rejects(
      () =>
        fastNonTransient.generateContent(
          { contents: 'Match plan' },
          { reasoningMode: 'deep_high' },
        ),
      /400 BAD_REQUEST/,
    );
    assert.deepEqual(fastNonTransientCalls, [DEEP_MODEL_ID, FAST_MODEL_ID]);
  });

  it('rethrows non-transient failover errors immediately and handles 404/deadline exhaustion in overload failover chain', async () => {
    // 1. Primary 503 -> first failover returns non-transient 400 -> rethrows immediately
    const nonTransientCalls: string[] = [];
    const nonTransientService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            nonTransientCalls.push(params.model);
            if (params.model === FAST_MODEL_ID) {
              const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
              err.status = 503;
              throw err;
            }
            const err = new Error('400 INVALID_ARGUMENT') as Error & { status?: number };
            err.status = 400;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () =>
        nonTransientService.generateContent({ contents: 'Check' }, { reasoningMode: 'fast_lite' }),
      /400 INVALID_ARGUMENT/,
    );
    assert.deepEqual(nonTransientCalls, [
      FAST_MODEL_ID,
      FAST_MODEL_ID,
      FAST_MODEL_ID,
      DEEP_MODEL_ID,
    ]);

    // 2. Primary 503 -> all failover models return 404 -> throws AnalystOverloadError(503) using original cause
    const notFoundFailoverService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            if (params.model === DEEP_MODEL_ID) {
              const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
              err.status = 503;
              throw err;
            }
            const err = new Error('404 NOT_FOUND') as Error & { status?: number };
            err.status = 404;
            throw err;
          }) as never,
        },
      }),
    });
    await assert.rejects(
      () =>
        notFoundFailoverService.generateContent(
          { contents: 'Check' },
          { reasoningMode: 'deep_high' },
        ),
      (err: unknown) => err instanceof AnalystOverloadError && err.status === 503,
    );

    // 3. Primary 503 + deadline exhausted before failover loop -> breaks and throws AnalystOverloadError(503)
    let fakeNow = 10_000;
    const deadlineExhaustedService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async () => {
            fakeNow += 45_000;
            const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
            err.status = 503;
            throw err;
          }) as never,
        },
      }),
    });
    await assert.rejects(
      () =>
        deadlineExhaustedService.generateContent(
          { contents: 'Check' },
          { reasoningMode: 'fast_lite', timeoutMs: 45_000 },
        ),
      (err: unknown) => err instanceof AnalystOverloadError && err.status === 503,
    );

    // 4. Primary non-transient 400 -> rethrows immediately without failover
    const primaryBadReq = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          generateContent: (async () => {
            const err = new Error('400 BAD_REQUEST') as Error & { status?: number };
            err.status = 400;
            throw err;
          }) as never,
        },
      }),
    });
    await assert.rejects(
      () => primaryBadReq.generateContent({ contents: 'Check' }, { reasoningMode: 'fast_lite' }),
      /400 BAD_REQUEST/,
    );
  });

  it('cascades fast_lite 404 through DEEP, EMERGENCY_OVERLOAD, and EMERGENCY_LITE and clears discovery cache on 404', async () => {
    const calledModels: string[] = [];
    let listCalls = 0;

    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          list: async () => {
            listCalls += 1;
            return {
              models: [{ name: `models/${FAST_MODEL_ID}` }, { name: `models/${DEEP_MODEL_ID}` }],
            };
          },
          generateContent: (async (params: { model: string }) => {
            calledModels.push(params.model);
            if (params.model === EMERGENCY_LITE_MODEL_ID) {
              return { text: '{"ok":true,"model":"emergency-lite"}' };
            }
            const err = new Error(`404 NOT_FOUND: ${params.model}`) as Error & { status?: number };
            err.status = 404;
            throw err;
          }) as never,
        },
      }),
    });

    // Populate discovery cache first
    await service.discoverModels();
    assert.equal(listCalls, 1);

    const res = await service.generateContent(
      { contents: 'Quick tactical briefing' },
      { reasoningMode: 'fast_lite' },
    );
    assert.equal(res.text, '{"ok":true,"model":"emergency-lite"}');
    assert.deepEqual(calledModels, [
      FAST_MODEL_ID,
      DEEP_MODEL_ID,
      EMERGENCY_OVERLOAD_MODEL_ID,
      EMERGENCY_LITE_MODEL_ID,
    ]);

    // Discovery cache must have been invalidated by the 404 responses
    await service.discoverModels();
    assert.equal(listCalls, 2);
  });

  it('cascades deep 404 through fallback/fast 404 or 503 into EMERGENCY_OVERLOAD and EMERGENCY_LITE', async () => {
    // 1. Deep 404 -> Fast 404 -> Emergency Overload 404 -> Emergency Lite succeeds
    const calledOn404s: string[] = [];
    const deep404Service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            calledOn404s.push(params.model);
            if (params.model === EMERGENCY_LITE_MODEL_ID) {
              return { text: '{"ok":true,"tier":"emergency-lite"}' };
            }
            const err = new Error('404 NOT_FOUND') as Error & { status?: number };
            err.status = 404;
            throw err;
          }) as never,
        },
      }),
    });

    const res1 = await deep404Service.generateContent(
      { contents: 'Deep audit' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res1.text, '{"ok":true,"tier":"emergency-lite"}');
    assert.deepEqual(calledOn404s, [
      DEEP_MODEL_ID,
      FAST_MODEL_ID,
      EMERGENCY_OVERLOAD_MODEL_ID,
      EMERGENCY_LITE_MODEL_ID,
    ]);

    // 2. Deep 404 -> Fast 503 (single retry cap) -> Emergency Overload succeeds
    const calledOnMixed: string[] = [];
    const deep404Then503Service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            calledOnMixed.push(params.model);
            if (params.model === DEEP_MODEL_ID) {
              const err = new Error('404 NOT_FOUND') as Error & { status?: number };
              err.status = 404;
              throw err;
            }
            if (params.model === FAST_MODEL_ID) {
              const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
              err.status = 503;
              throw err;
            }
            return { text: '{"ok":true,"tier":"emergency-overload"}' };
          }) as never,
        },
      }),
    });

    const res2 = await deep404Then503Service.generateContent(
      { contents: 'Deep audit' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res2.text, '{"ok":true,"tier":"emergency-overload"}');
    assert.deepEqual(calledOnMixed, [
      DEEP_MODEL_ID,
      FAST_MODEL_ID,
      FAST_MODEL_ID,
      EMERGENCY_OVERLOAD_MODEL_ID,
    ]);
  });

  it('cascades deep timeout + fast 404 into emergency models and preserves 504 on pure timeout+404 exhaustion', async () => {
    // 1. Deep timeout -> Fast 404 -> Emergency Overload 404 -> Emergency Lite succeeds (and clears cache on failover 404)
    const calledModels: string[] = [];
    let fakeNow = 10_000;
    let listCalls = 0;

    const cascadeService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          list: async () => {
            listCalls += 1;
            return { models: [{ name: `models/${DEEP_MODEL_ID}` }] };
          },
          generateContent: (async (params: { model: string }) => {
            calledModels.push(params.model);
            if (params.model === DEEP_MODEL_ID) {
              fakeNow += 40_000;
              const err = new Error('timed out');
              err.name = 'TimeoutError';
              throw err;
            }
            if (params.model === EMERGENCY_LITE_MODEL_ID) {
              return { text: '{"ok":true,"recovered":"emergency-lite"}' };
            }
            const err = new Error('404 NOT_FOUND') as Error & { status?: number };
            err.status = 404;
            throw err;
          }) as never,
        },
      }),
    });

    await cascadeService.discoverModels();
    assert.equal(listCalls, 1);

    const res = await cascadeService.generateContent(
      { contents: 'Deep debrief' },
      { reasoningMode: 'deep_high' },
    );
    assert.equal(res.text, '{"ok":true,"recovered":"emergency-lite"}');
    assert.deepEqual(calledModels, [
      DEEP_MODEL_ID,
      FAST_MODEL_ID,
      EMERGENCY_OVERLOAD_MODEL_ID,
      EMERGENCY_LITE_MODEL_ID,
    ]);

    // Failover 404 must clear discovery cache
    await cascadeService.discoverModels();
    assert.equal(listCalls, 2);

    // 2. Deep timeout -> all failover models return 404 -> preserves AnalystTimeoutError (HTTP 504)
    fakeNow = 10_000;
    const timeoutThenAll404 = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            if (params.model === DEEP_MODEL_ID) {
              fakeNow += 40_000;
              const err = new Error('timed out');
              err.name = 'TimeoutError';
              throw err;
            }
            const err = new Error('404 NOT_FOUND') as Error & { status?: number };
            err.status = 404;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () =>
        timeoutThenAll404.generateContent(
          { contents: 'Deep debrief' },
          { reasoningMode: 'deep_high' },
        ),
      AnalystTimeoutError,
    );
  });

  it('preserves HTTP 429 when deep times out, fast returns 429, and emergency models return 404', async () => {
    const calledModels: string[] = [];
    let fakeNow = 10_000;

    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async () => {},
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            calledModels.push(params.model);
            if (params.model === DEEP_MODEL_ID) {
              fakeNow += 40_000;
              const err = new Error('timed out');
              err.name = 'TimeoutError';
              throw err;
            }
            if (params.model === FAST_MODEL_ID) {
              const err = new Error(
                '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"You exceeded your current quota (PerDay)."}}',
              ) as Error & { status?: number };
              err.status = 429;
              throw err;
            }
            const err = new Error('404 NOT_FOUND') as Error & { status?: number };
            err.status = 404;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () => service.generateContent({ contents: 'Deep debrief' }, { reasoningMode: 'deep_high' }),
      (err: unknown) => err instanceof AnalystOverloadError && err.status === 429,
    );
    assert.deepEqual(calledModels, [
      DEEP_MODEL_ID,
      FAST_MODEL_ID,
      EMERGENCY_OVERLOAD_MODEL_ID,
      EMERGENCY_LITE_MODEL_ID,
    ]);
  });

  it('aborts immediately on non-transient 400/401 errors during 404 failover and shares one aiTraceId across failovers', async () => {
    // 1. Primary 404 -> first failover returns 400 -> aborts immediately without calling emergency models
    const callsOn400: string[] = [];
    const abort400Service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            callsOn400.push(params.model);
            if (params.model === FAST_MODEL_ID) {
              const err = new Error('404 NOT_FOUND') as Error & { status?: number };
              err.status = 404;
              throw err;
            }
            const err = new Error('400 INVALID_ARGUMENT') as Error & { status?: number };
            err.status = 400;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () => abort400Service.generateContent({ contents: 'Check' }, { reasoningMode: 'fast_lite' }),
      /400 INVALID_ARGUMENT/,
    );
    assert.deepEqual(callsOn400, [FAST_MODEL_ID, DEEP_MODEL_ID]);

    // 2. Primary 401 -> aborts immediately without calling any failover model
    const callsOn401: string[] = [];
    const abort401Service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            callsOn401.push(params.model);
            const err = new Error('401 UNAUTHENTICATED') as Error & { status?: number };
            err.status = 401;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () => abort401Service.generateContent({ contents: 'Check' }, { reasoningMode: 'deep_high' }),
      /401 UNAUTHENTICATED/,
    );
    assert.deepEqual(callsOn401, [DEEP_MODEL_ID]);

    // 3. Shared aiTraceId and isFailover flags across primary + failover cascade
    const seenTraces: Array<{ model: string; traceId?: string; isFailover?: boolean }> = [];
    const tracedService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      observability: {
        enabled: true,
        host: 'https://us.i.posthog.com',
        privacyMode: false,
        createGeminiClient: () =>
          ({
            models: {
              generateContent: (async (
                params: { model: string },
                trace?: { traceId?: string; isFailover?: boolean },
              ) => {
                seenTraces.push({
                  model: params.model,
                  traceId: trace?.traceId,
                  isFailover: trace?.isFailover,
                });
                if (params.model === FAST_MODEL_ID) {
                  const err = new Error('404 NOT_FOUND') as Error & { status?: number };
                  err.status = 404;
                  throw err;
                }
                return { text: '{"ok":true}' };
              }) as never,
            },
          }) as never,
        shutdown: async () => {},
      },
    });

    const tracedRes = await tracedService.generateContent(
      { contents: 'Trace check' },
      { reasoningMode: 'fast_lite' },
    );
    assert.equal(tracedRes.text, '{"ok":true}');
    assert.equal(seenTraces.length, 2);
    assert.ok(seenTraces[0].traceId);
    assert.equal(seenTraces[0].traceId, seenTraces[1].traceId);
    assert.equal(seenTraces[0].isFailover, false);
    assert.equal(seenTraces[1].isFailover, true);
  });

  it('R586: createGeminiClient constructs a GoogleGenAI client and default GeminiService.sleep resolves via timer', async () => {
    const client = createGeminiClient('test-gemini-client-key');
    assert.equal(typeof client.models.generateContent, 'function');
    assert.equal(typeof client.models.list, 'function');

    // Exercise default GeminiService.sleep without waiting 1500ms by intercepting setTimeout
    const originalSetTimeout = globalThis.setTimeout;
    const capturedDelays: number[] = [];
    globalThis.setTimeout = ((
      fn: (...args: unknown[]) => void,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (delay === 1500) {
        capturedDelays.push(delay);
        return originalSetTimeout(fn, 1, ...args);
      }
      return originalSetTimeout(fn, delay, ...args);
    }) as typeof setTimeout;

    try {
      let attempts = 0;
      const service = new GeminiService({
        config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
        clientFactory: () => ({
          models: {
            generateContent: (async () => {
              attempts += 1;
              if (attempts === 1) {
                const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
                err.status = 503;
                throw err;
              }
              return { text: '{"ok":true}' };
            }) as never,
          },
        }),
      });

      const res = await service.generateContent(
        { contents: 'Retry sleep check' },
        { reasoningMode: 'fast_lite' },
      );
      assert.equal(res.text, '{"ok":true}');
      assert.equal(res.failoverUsed, false);
      assert.equal(attempts, 2);
      assert.deepEqual(capturedDelays, [1500]);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
    }
  });

  it('R632: honors primaryTimeoutCapMs to fail over deep save-import turns early to FAST_MODEL_ID and reports failoverUsed', async () => {
    const originalSetTimeout = globalThis.setTimeout;
    const capturedTimeouts: number[] = [];
    globalThis.setTimeout = ((
      fn: (...args: unknown[]) => void,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (typeof delay === 'number' && delay >= 1_000) {
        capturedTimeouts.push(delay);
        // Fire the primary capped timeout immediately so the test runs in milliseconds
        if (capturedTimeouts.length === 1) {
          return originalSetTimeout(fn, 5, ...args);
        }
      }
      return originalSetTimeout(fn, delay, ...args);
    }) as typeof setTimeout;

    try {
      const modelsCalled: string[] = [];
      const service = new GeminiService({
        config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
        clientFactory: () => ({
          models: {
            generateContent: (async (params: { model: string }) => {
              modelsCalled.push(params.model);
              if (params.model === DEEP_MODEL_ID) {
                return await new Promise(() => {});
              }
              return { text: '{"ok":true,"model":"fast"}' };
            }) as never,
          },
        }),
      });

      const res = await service.generateContent(
        { contents: 'Deep save import audit' },
        { reasoningMode: 'deep_high', timeoutMs: 60_000, primaryTimeoutCapMs: 19_000 },
      );

      assert.equal(res.text, '{"ok":true,"model":"fast"}');
      assert.equal(res.failoverUsed, true);
      assert.deepEqual(modelsCalled, [DEEP_MODEL_ID, FAST_MODEL_ID]);
      const primaryTimeout = capturedTimeouts[0];
      assert.ok(primaryTimeout !== undefined, 'Expected timeout timer for DEEP_MODEL_ID');
      assert.ok(
        primaryTimeout <= 19_000 && primaryTimeout >= 18_000,
        `Expected capped primary timeout between 18s and 19s, got ${primaryTimeout}ms`,
      );
    } finally {
      globalThis.setTimeout = originalSetTimeout;
    }
  });

  it('R661: propagates caller abortSignal via AbortSignal.any, rejects with AnalystAbortedError, and skips failover retries', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    let calls = 0;
    const entered = createDeferred<void>();
    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { config?: { abortSignal?: AbortSignal } }) => {
            calls += 1;
            entered.resolve();
            return await new Promise((_resolve, reject) => {
              params.config?.abortSignal?.addEventListener(
                'abort',
                () => reject(new Error('aborted by signal')),
                { once: true },
              );
            });
          }) as never,
        },
      }),
    });

    // Pre-aborted signal rejects immediately without calling upstream
    await assert.rejects(
      () =>
        service.generateContent(
          { contents: 'Pre-aborted request' },
          { reasoningMode: 'deep_high', abortSignal: preAborted.signal },
        ),
      AnalystAbortedError,
    );
    assert.equal(calls, 0);

    // Mid-flight caller abort aborts combined signal, skips failover, and leaves lastUpstreamFailure null
    const controller = new AbortController();
    const pending = service.generateContent(
      { contents: 'In-flight request' },
      { reasoningMode: 'deep_high', timeoutMs: 30_000, abortSignal: controller.signal },
    );
    await entered.promise;
    controller.abort();
    await assert.rejects(() => pending, AnalystAbortedError);
    assert.equal(calls, 1);
    assert.equal(service.getLastUpstreamFailure(), null);
  });

  it('R674: emits structured PostHog OTLP logs on failover start and exhaustion, and suppresses them when optOut is true', async () => {
    const records: PostHogLogRecord[] = [];
    configurePostHogLogsForTests({
      env: {
        POSTHOG_API_KEY: 'phc_failover_test_key',
        POSTHOG_HOST: 'https://eu.i.posthog.com',
        NODE_ENV: 'test',
      },
      createProvider: () => ({
        getLogger: () => ({
          emit: (record) => {
            records.push(record);
          },
        }),
        shutdown: async () => {},
      }),
    });

    try {
      // 1. Failover starts on 429 daily quota and recovers on backup model -> emits one warn log
      const recoveringService = new GeminiService({
        config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
        sleep: async () => {},
        clientFactory: () => ({
          models: {
            generateContent: (async (params: { model: string }) => {
              if (params.model === DEEP_MODEL_ID) {
                const err = new Error(
                  '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"You exceeded your current quota (PerDay)."}}',
                ) as Error & { status?: number };
                err.status = 429;
                throw err;
              }
              return { text: '{"ok":true}' };
            }) as never,
          },
        }),
      });

      await recoveringService.generateContent(
        { contents: 'Secret tactical prompt that must never appear in logs' },
        {
          reasoningMode: 'deep_high',
          trace: {
            route: '/api/fm27/tactical-chat',
            traceId: 'req-failover-recover',
            optOut: false,
          },
        },
      );

      assert.equal(records.length, 1);
      assert.equal(records[0].severityText, 'WARN');
      assert.equal(records[0].body, 'AI model failover started');
      assert.deepEqual(records[0].attributes, {
        request_id: 'req-failover-recover',
        route: '/api/fm27/tactical-chat',
        reason: 'overload',
        primary_model: DEEP_MODEL_ID,
        fallback_model: FAST_MODEL_ID,
        candidate_count: 3,
        status: 429,
      });
      assert.equal(JSON.stringify(records[0]).includes('Secret tactical prompt'), false);

      // 2. All failover candidates fail with 429 -> emits warn (started) + error (exhausted)
      records.length = 0;
      const exhaustedService = new GeminiService({
        config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
        sleep: async () => {},
        clientFactory: () => ({
          models: {
            generateContent: (async () => {
              const err = new Error(
                '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"You exceeded your current quota (PerDay)."}}',
              ) as Error & { status?: number };
              err.status = 429;
              throw err;
            }) as never,
          },
        }),
      });

      await assert.rejects(
        () =>
          exhaustedService.generateContent(
            { contents: 'Exhausted prompt' },
            {
              reasoningMode: 'deep_high',
              trace: {
                route: '/api/fm27/journey-report',
                traceId: 'req-failover-exhausted',
                optOut: false,
              },
            },
          ),
        (err: unknown) => err instanceof AnalystOverloadError && err.status === 429,
      );

      assert.equal(records.length, 2);
      assert.equal(records[0].severityText, 'WARN');
      assert.equal(records[1].severityText, 'ERROR');
      assert.equal(records[1].body, 'AI model failover exhausted');
      assert.deepEqual(records[1].attributes, {
        request_id: 'req-failover-exhausted',
        route: '/api/fm27/journey-report',
        reason: 'quota_rate_limit',
        primary_model: DEEP_MODEL_ID,
        attempted_models: [
          FAST_MODEL_ID,
          EMERGENCY_OVERLOAD_MODEL_ID,
          EMERGENCY_LITE_MODEL_ID,
        ].join(','),
        status: 429,
      });

      // 3. Opted-out session emits zero PostHog operational logs even on complete failover exhaustion
      records.length = 0;
      await assert.rejects(
        () =>
          exhaustedService.generateContent(
            { contents: 'Opted-out prompt' },
            {
              reasoningMode: 'deep_high',
              trace: {
                route: '/api/fm27/tactical-chat',
                traceId: 'req-failover-opt-out',
                optOut: true,
              },
            },
          ),
        (err: unknown) => err instanceof AnalystOverloadError && err.status === 429,
      );
      assert.equal(records.length, 0);
    } finally {
      resetPostHogLogsForTests();
    }
  });

  it('R689: aborts immediately (<100ms) during 503 overload backoff sleep and skips failover models', async () => {
    const calledModels: string[] = [];
    const controller = new AbortController();
    const service = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            calledModels.push(params.model);
            setImmediate(() => controller.abort());
            const err = new Error('503 Service Unavailable') as Error & { status?: number };
            err.status = 503;
            throw err;
          }) as never,
        },
      }),
    });

    await measureAsyncWithGuardrail({
      label: 'abort during retry backoff',
      run: () =>
        assert.rejects(
          () =>
            service.generateContent(
              { contents: 'Match debrief prompt' },
              { reasoningMode: 'deep_high', abortSignal: controller.signal },
            ),
          AnalystAbortedError,
        ),
    });
    assert.deepEqual(
      calledModels,
      [DEEP_MODEL_ID],
      'Expected zero retry or failover attempts after abort during backoff',
    );

    // Also verify custom sleep option remains abort-aware and backwards-compatible
    const customCalledModels: string[] = [];
    const customController = new AbortController();
    const customSleepService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {
        customController.abort();
      },
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            customCalledModels.push(params.model);
            const err = new Error('503 Service Unavailable') as Error & { status?: number };
            err.status = 503;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () =>
        customSleepService.generateContent(
          { contents: 'Custom sleep abort check' },
          { reasoningMode: 'deep_high', abortSignal: customController.signal },
        ),
      AnalystAbortedError,
    );
    assert.deepEqual(customCalledModels, [DEEP_MODEL_ID]);
  });

  it('R741: retries and fails over fast_lite on transient upstream 503/504/DEADLINE_EXCEEDED timeouts and returns accurate overload message on exhaustion', async () => {
    assert.equal(isTransientUpstreamTimeoutError(null), false);
    assert.equal(isTransientUpstreamTimeoutError(new AnalystTimeoutError(45_000)), false);
    assert.equal(isTransientUpstreamTimeoutError(new AnalystAbortedError()), false);
    assert.equal(isTransientUpstreamTimeoutError({ status: 504 }), true);
    assert.equal(isTransientUpstreamTimeoutError({ code: 'DEADLINE_EXCEEDED' }), true);
    assert.equal(isTransientUpstreamTimeoutError(new Error('504 Gateway Timeout')), true);
    assert.equal(isTransientOverloadError({ status: 504 }), true);
    assert.equal(isTransientOverloadError(new Error('DEADLINE_EXCEEDED')), true);
    assert.match(
      formatFriendlyGeminiError({ status: 504, message: '504 Gateway Timeout' }),
      /temporarily busy due to high demand/i,
    );

    // 1. fast_lite receives upstream 503 with "timeout" wording -> retries primary twice -> fails over to DEEP_MODEL_ID and succeeds
    const calledModels: string[] = [];
    const sleepDelays: number[] = [];
    let fakeNow = 10_000;
    const fastFailoverService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async (ms: number) => {
        sleepDelays.push(ms);
        fakeNow += ms;
      },
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            calledModels.push(params.model);
            fakeNow += 1_000;
            if (params.model === FAST_MODEL_ID) {
              const err = new Error(
                '{"error":{"code":503,"status":"UNAVAILABLE","message":"Upstream request timeout while overloaded"}}',
              ) as Error & { status?: number };
              err.status = 503;
              throw err;
            }
            return { text: '{"headlineVerdict":"Recovered via failover"}' };
          }) as never,
        },
      }),
    });

    const recovered = await fastFailoverService.generateContent(
      { contents: 'Match debrief' },
      { reasoningMode: 'fast_lite', timeoutMs: 45_000 },
    );
    assert.equal(recovered.text, '{"headlineVerdict":"Recovered via failover"}');
    assert.equal(recovered.failoverUsed, true);
    assert.deepEqual(calledModels, [FAST_MODEL_ID, FAST_MODEL_ID, FAST_MODEL_ID, DEEP_MODEL_ID]);
    assert.deepEqual(sleepDelays, [1500, 3000]);

    // 2. fast_lite receives 504/DEADLINE_EXCEEDED across all models -> throws AnalystOverloadError(503), NOT false 45s AnalystTimeoutError
    const exhaustedModels: string[] = [];
    fakeNow = 10_000;
    const fastExhaustedService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async (ms: number) => {
        fakeNow += ms;
      },
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            exhaustedModels.push(params.model);
            fakeNow += 500;
            const err = new Error('504 DEADLINE_EXCEEDED: gateway timeout') as Error & {
              status?: number;
            };
            err.status = 504;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () =>
        fastExhaustedService.generateContent(
          { contents: 'Match debrief' },
          { reasoningMode: 'fast_lite', timeoutMs: 45_000 },
        ),
      (err: unknown) => {
        assert.ok(err instanceof AnalystOverloadError, `Expected AnalystOverloadError, got ${err}`);
        assert.equal(err.status, 503);
        assert.doesNotMatch(err.message, /timed out after 45s/i);
        assert.match(err.message, /temporarily busy|high demand/i);
        return true;
      },
    );
    assert.deepEqual(exhaustedModels, [
      FAST_MODEL_ID,
      FAST_MODEL_ID,
      FAST_MODEL_ID,
      DEEP_MODEL_ID,
      DEEP_MODEL_ID,
      EMERGENCY_OVERLOAD_MODEL_ID,
      EMERGENCY_OVERLOAD_MODEL_ID,
      EMERGENCY_LITE_MODEL_ID,
      EMERGENCY_LITE_MODEL_ID,
    ]);

    // 3. Remaining budget <= 500ms after upstream 504 skips both retry sleep and failover
    const budgetModels: string[] = [];
    const budgetSleeps: number[] = [];
    fakeNow = 10_000;
    const tightBudgetService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async (ms: number) => {
        budgetSleeps.push(ms);
        fakeNow += ms;
      },
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            budgetModels.push(params.model);
            fakeNow += 44_600;
            const err = new Error('504 Gateway Timeout') as Error & { status?: number };
            err.status = 504;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () =>
        tightBudgetService.generateContent(
          { contents: 'Tight budget debrief' },
          { reasoningMode: 'fast_lite', timeoutMs: 45_000 },
        ),
      (err: unknown) => err instanceof AnalystOverloadError && err.status === 503,
    );
    assert.deepEqual(budgetModels, [FAST_MODEL_ID]);
    assert.deepEqual(budgetSleeps, []);
  });

  it('R741: retries deep_high primary on upstream 504 before downgrading, preserves local deadline timeout and caller abort', async (t) => {
    // 1. deep_high primary gets 504 DEADLINE_EXCEEDED -> retries primary twice before downgrading to FAST_MODEL_ID
    const deepCalls: string[] = [];
    const deepSleeps: number[] = [];
    let fakeNow = 10_000;
    const deepService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      now: () => fakeNow,
      sleep: async (ms: number) => {
        deepSleeps.push(ms);
        fakeNow += ms;
      },
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            deepCalls.push(params.model);
            fakeNow += 1_000;
            if (params.model === DEEP_MODEL_ID) {
              const err = new Error('DEADLINE_EXCEEDED: upstream gateway timeout') as Error & {
                status?: number;
              };
              err.status = 504;
              throw err;
            }
            return { text: '{"ok":true,"downgraded":true}' };
          }) as never,
        },
      }),
    });

    const deepRes = await deepService.generateContent(
      { contents: 'Deep tactical audit' },
      { reasoningMode: 'deep_high', timeoutMs: 60_000 },
    );
    assert.equal(deepRes.text, '{"ok":true,"downgraded":true}');
    assert.equal(deepRes.failoverUsed, true);
    assert.deepEqual(deepCalls, [DEEP_MODEL_ID, DEEP_MODEL_ID, DEEP_MODEL_ID, FAST_MODEL_ID]);
    assert.deepEqual(deepSleeps, [1500, 3000]);

    // 2. Genuine local deadline timeout on fast_lite still throws AnalystTimeoutError with 0 failover calls
    const localTimeoutCalls: string[] = [];
    const localHang = createDeferred<void>();
    const localTimeoutService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            localTimeoutCalls.push(params.model);
            await localHang.promise;
            return { text: '{}' };
          }) as never,
        },
      }),
    });

    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const pendingTimeout = assert.rejects(
        () =>
          localTimeoutService.generateContent(
            { contents: 'Local timeout test' },
            { reasoningMode: 'fast_lite', timeoutMs: 600 },
          ),
        AnalystTimeoutError,
      );
      await flushMicrotasks(6);
      t.mock.timers.tick(650);
      await pendingTimeout;
    } finally {
      t.mock.timers.reset();
    }
    assert.deepEqual(localTimeoutCalls, [FAST_MODEL_ID]);

    // 3. Caller abort during upstream 504 rejects immediately with AnalystAbortedError (0 retries, 0 failovers)
    const abortCalls: string[] = [];
    const abortController = new AbortController();
    const abortService = new GeminiService({
      config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
      sleep: async () => {
        throw new Error('sleep should not run after caller abort');
      },
      clientFactory: () => ({
        models: {
          generateContent: (async (params: { model: string }) => {
            abortCalls.push(params.model);
            abortController.abort();
            const err = new Error('504 Gateway Timeout') as Error & { status?: number };
            err.status = 504;
            throw err;
          }) as never,
        },
      }),
    });

    await assert.rejects(
      () =>
        abortService.generateContent(
          { contents: 'Aborted 504 test' },
          { reasoningMode: 'fast_lite', abortSignal: abortController.signal },
        ),
      AnalystAbortedError,
    );
    assert.deepEqual(abortCalls, [FAST_MODEL_ID]);
  });

  it('R808: fails over stalled fast_lite primary sequentially to emergency models within timeoutMs and logs accurate PostHog failover metadata', async () => {
    const records: PostHogLogRecord[] = [];
    configurePostHogLogsForTests({
      env: {
        POSTHOG_API_KEY: 'phc_r808_failover_key',
        POSTHOG_HOST: 'https://eu.i.posthog.com',
        NODE_ENV: 'test',
      },
      createProvider: () => ({
        getLogger: () => ({
          emit: (record) => {
            records.push(record);
          },
        }),
        shutdown: async () => {},
      }),
    });

    const originalSetTimeout = globalThis.setTimeout;
    let fakeNow = 100_000;
    const capturedDelays: number[] = [];
    globalThis.setTimeout = ((
      fn: (...args: unknown[]) => void,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (typeof delay === 'number' && delay >= 1_000) {
        capturedDelays.push(delay);
        return originalSetTimeout(() => {
          fakeNow += delay;
          fn(...args);
        }, 5);
      }
      return originalSetTimeout(fn, delay, ...args);
    }) as typeof setTimeout;

    try {
      const modelsCalled: string[] = [];
      const service = new GeminiService({
        config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
        now: () => fakeNow,
        clientFactory: () => ({
          models: {
            generateContent: (async (params: {
              model: string;
              config?: { abortSignal?: AbortSignal };
            }) => {
              modelsCalled.push(params.model);
              if (params.model === EMERGENCY_LITE_MODEL_ID) {
                return { text: '{"ok":true,"model":"emergency_lite"}' };
              }
              return await new Promise((_resolve, reject) => {
                params.config?.abortSignal?.addEventListener(
                  'abort',
                  () => reject(new Error('local slice timeout')),
                  { once: true },
                );
              });
            }) as never,
          },
        }),
      });

      const res = await service.generateContent(
        { contents: 'Match debrief fast_lite timeout failover' },
        {
          reasoningMode: 'fast_lite',
          timeoutMs: 45_000,
          trace: { route: '/api/fm27/match-debrief', traceId: 'req-r808-fast' },
        },
      );

      assert.equal(res.text, '{"ok":true,"model":"emergency_lite"}');
      assert.equal(res.failoverUsed, true);
      assert.deepEqual(modelsCalled, [
        FAST_MODEL_ID,
        EMERGENCY_OVERLOAD_MODEL_ID,
        EMERGENCY_LITE_MODEL_ID,
      ]);
      // Primary ~30,150 ms, first emergency slice ~7,425 ms, final emergency slice ~7,425 ms (total <= 45,000 ms)
      assert.equal(capturedDelays.length, 3);
      assert.ok(capturedDelays[0] >= 30_000 && capturedDelays[0] <= 30_200);
      assert.ok(capturedDelays[1] >= 7_000 && capturedDelays[1] <= 7_500);
      assert.ok(capturedDelays[2] >= 7_000 && capturedDelays[2] <= 7_500);

      const startedLog = records.find((r) => r.body === 'AI model failover started');
      assert.ok(startedLog, 'Expected AI model failover started PostHog log');
      assert.equal(startedLog.attributes?.reason, 'timeout');
      assert.equal(startedLog.attributes?.primary_model, FAST_MODEL_ID);
      assert.equal(startedLog.attributes?.fallback_model, EMERGENCY_OVERLOAD_MODEL_ID);
      assert.equal(startedLog.attributes?.candidate_count, 2);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      resetPostHogLogsForTests();
    }
  });

  it('R808: slices deep_high failover deadline across all backup and emergency models, preserves short-budget errors, and aborts immediately on callerAbortSignal', async () => {
    const records: PostHogLogRecord[] = [];
    configurePostHogLogsForTests({
      env: {
        POSTHOG_API_KEY: 'phc_r808_deep_key',
        POSTHOG_HOST: 'https://eu.i.posthog.com',
        NODE_ENV: 'test',
      },
      createProvider: () => ({
        getLogger: () => ({
          emit: (record) => {
            records.push(record);
          },
        }),
        shutdown: async () => {},
      }),
    });

    const originalSetTimeout = globalThis.setTimeout;
    let fakeNow = 200_000;
    const capturedDelays: number[] = [];
    globalThis.setTimeout = ((
      fn: (...args: unknown[]) => void,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (typeof delay === 'number' && delay >= 1_000) {
        capturedDelays.push(delay);
        return originalSetTimeout(() => {
          fakeNow += delay;
          fn(...args);
        }, 5);
      }
      return originalSetTimeout(fn, delay, ...args);
    }) as typeof setTimeout;

    try {
      // 1. deep_high with stalled primary + stalled backups reaches every candidate before AnalystTimeoutError
      const deepModelsCalled: string[] = [];
      const deepService = new GeminiService({
        config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
        now: () => fakeNow,
        clientFactory: () => ({
          models: {
            generateContent: (async (params: {
              model: string;
              config?: { abortSignal?: AbortSignal };
            }) => {
              deepModelsCalled.push(params.model);
              return await new Promise((_resolve, reject) => {
                params.config?.abortSignal?.addEventListener(
                  'abort',
                  () => reject(new Error('stalled candidate')),
                  { once: true },
                );
              });
            }) as never,
          },
        }),
      });

      await assert.rejects(
        () =>
          deepService.generateContent(
            { contents: 'Deep stall chain' },
            {
              reasoningMode: 'deep_high',
              timeoutMs: 60_000,
              trace: { route: '/api/fm27/tactical-chat', traceId: 'req-r808-deep' },
            },
          ),
        AnalystTimeoutError,
      );
      assert.deepEqual(deepModelsCalled, [
        DEEP_MODEL_ID,
        FAST_MODEL_ID,
        EMERGENCY_OVERLOAD_MODEL_ID,
        EMERGENCY_LITE_MODEL_ID,
      ]);
      // 40,200 primary + 3 x 6,600 failover slices
      assert.equal(capturedDelays.length, 4);
      assert.ok(capturedDelays[1] >= 6_000 && capturedDelays[1] <= 7_000);
      assert.ok(capturedDelays[2] >= 6_000 && capturedDelays[2] <= 7_000);
      assert.ok(capturedDelays[3] >= 6_000 && capturedDelays[3] <= 7_000);

      const exhaustedLog = records.find((r) => r.body === 'AI model failover exhausted');
      assert.ok(exhaustedLog, 'Expected AI model failover exhausted log');
      assert.equal(
        exhaustedLog.attributes?.attempted_models,
        [FAST_MODEL_ID, EMERGENCY_OVERLOAD_MODEL_ID, EMERGENCY_LITE_MODEL_ID].join(','),
      );
      assert.equal(exhaustedLog.attributes?.status, 504);

      // 2. Caller abort during a sliced failover attempt aborts immediately with AnalystAbortedError
      const abortController = new AbortController();
      const abortModelsCalled: string[] = [];
      const abortService = new GeminiService({
        config: loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv),
        now: () => fakeNow,
        clientFactory: () => ({
          models: {
            generateContent: (async (params: {
              model: string;
              config?: { abortSignal?: AbortSignal };
            }) => {
              abortModelsCalled.push(params.model);
              if (params.model === EMERGENCY_OVERLOAD_MODEL_ID) {
                abortController.abort();
              }
              return await new Promise((_resolve, reject) => {
                params.config?.abortSignal?.addEventListener(
                  'abort',
                  () => reject(new Error('aborted')),
                  { once: true },
                );
              });
            }) as never,
          },
        }),
      });

      await assert.rejects(
        () =>
          abortService.generateContent(
            { contents: 'Abort during failover slice' },
            {
              reasoningMode: 'fast_lite',
              timeoutMs: 45_000,
              abortSignal: abortController.signal,
            },
          ),
        AnalystAbortedError,
      );
      assert.deepEqual(abortModelsCalled, [FAST_MODEL_ID, EMERGENCY_OVERLOAD_MODEL_ID]);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      resetPostHogLogsForTests();
    }
  });
});
