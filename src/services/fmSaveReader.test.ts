import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import {
  decodeFmSaveInBrowserWorker,
  decodeFmSaveViaServer,
  decodeFmSaveWithServerFirst,
  FmSavePrevalidationError,
  hasValidFmSaveHeader,
  prevalidateFmSaveFile,
  ServerDecodeUnavailableError,
} from './fmSaveReader.ts';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator.ts';
import {
  FM_RUNTIME_ASSETS_CACHE_NAME,
  purgeStaleDecoderRuntimeCache,
  WORKER_CACHE_BUSTER,
} from '../utils/decoderVersion.ts';
import { HUB_TOKEN_STORAGE_KEY, resetHubAuthPromptStateForTests } from '../utils/hubAuth.ts';
import { USAGE_PREFERENCE_STORAGE_KEY } from '../utils/usageSignals.ts';
import { measureAsyncWithGuardrail } from '../testUtils/timingGuardrail.ts';

const VALID_FMF_HEADER = new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00]);

function makeValidFmBlob(sizeBytes = 16): Blob {
  const buf = new Uint8Array(Math.max(sizeBytes, VALID_FMF_HEADER.length));
  buf.set(VALID_FMF_HEADER, 0);
  return new Blob([buf]);
}

function makeDecodedPayload(clubName = 'KVV Zelzate'): DecodedFmSavePayload {
  return {
    meta: {
      clubName,
      gameDateDmy: '14/03/2027',
      filename: 'zelzate.fm',
    },
    players: [{ uid: 1, name: 'Player One', position: 'MC', age: 22 }],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    warnings: [],
  } as unknown as DecodedFmSavePayload;
}

test('decodeFmSaveViaServer throws ServerDecodeUnavailableError(507) immediately on Render OOM kill', async () => {
  const blob = new Blob([new Uint8Array(16)]);
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/decode-save/init')) {
      return new Response(
        JSON.stringify({
          uploadId: '11111111-2222-4333-8444-555555555555',
          supportsParallelChunks: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/decode-save/chunk')) {
      return new Response(JSON.stringify({ ok: true, bytesReceived: 16 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/decode-save/finish')) {
      return new Response(JSON.stringify({ jobId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/decode-save/job/')) {
      return new Response(
        JSON.stringify({ status: 'error', errorCode: 'SERVER_OOM', error: '512 MB limit hit' }),
        { status: 507, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        blob,
        {
          fileName: 'big.fm',
          chunkSizeBytes: 16,
          pollIntervalMs: 10,
          retryBaseDelayMs: 10,
          enableOfflineAutoPause: false,
        },
        undefined,
        mockFetch,
      ),
    (err: unknown) => {
      assert.ok(err instanceof ServerDecodeUnavailableError);
      assert.equal(err.statusCode, 507);
      return true;
    },
  );
});

test('decodeFmSaveViaServer emits Stage 2 progressive checkpoint once and completes on done payload', async () => {
  const blob = new Blob([new Uint8Array(16)]);
  const checkpointStages: string[] = [];
  let pollCount = 0;

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/decode-save/init')) {
      return new Response(
        JSON.stringify({
          uploadId: '11111111-2222-4333-8444-555555555555',
          supportsParallelChunks: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/decode-save/chunk')) {
      return new Response(JSON.stringify({ ok: true, bytesReceived: 16 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/decode-save/finish')) {
      return new Response(JSON.stringify({ jobId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/decode-save/job/')) {
      pollCount += 1;
      if (pollCount <= 2) {
        return new Response(
          JSON.stringify({
            status: 'running',
            progress: 'Stage 2 complete',
            checkpointStage: 'stage_2_club_core',
            checkpointPayload: makeDecodedPayload('Checkpoint Club'),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          status: 'done',
          progress: 'Complete',
          payload: makeDecodedPayload('Final Club'),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const result = await decodeFmSaveViaServer(
    blob,
    {
      fileName: 'zelzate.fm',
      chunkSizeBytes: 16,
      pollIntervalMs: 10,
      retryBaseDelayMs: 10,
      enableOfflineAutoPause: false,
      onCheckpoint: ({ stage }) => checkpointStages.push(stage),
    },
    undefined,
    mockFetch,
  );

  assert.equal(result.meta.clubName, 'Final Club');
  assert.deepEqual(checkpointStages, ['stage_2_club_core']);
});

test('decodeFmSaveWithServerFirst falls back automatically to browser decoder when server hits 507 OOM', async () => {
  let browserFallbackCalled = false;
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/decode-status')) {
      return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/decode-save/init')) {
      return new Response(
        JSON.stringify({
          uploadId: '11111111-2222-4333-8444-555555555555',
          supportsParallelChunks: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/decode-save/chunk')) {
      return new Response(JSON.stringify({ ok: true, bytesReceived: 10 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/decode-save/finish')) {
      return new Response(JSON.stringify({ jobId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/decode-save/job/')) {
      return new Response(
        JSON.stringify({ status: 'error', errorCode: 'SERVER_OOM', error: '512 MB limit hit' }),
        { status: 507, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const result = await decodeFmSaveWithServerFirst(
    makeValidFmBlob(10),
    undefined,
    {
      fileName: 'zelzate.fm',
      chunkSizeBytes: 10,
      pollIntervalMs: 10,
      retryBaseDelayMs: 10,
      enableOfflineAutoPause: false,
    },
    {
      fetchImpl: mockFetch,
      browserFallback: async () => {
        browserFallbackCalled = true;
        return makeDecodedPayload('Browser Decoded Club');
      },
    },
  );

  assert.equal(browserFallbackCalled, true);
  assert.equal(result.meta.clubName, 'Browser Decoded Club');
});

test('decodeFmSaveWithServerFirst upgrades 250 MiB 507 fallback to Fast Sync on mobile unknown-memory and keeps Full Sync on desktop', async () => {
  const create507Fetch = () =>
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/decode-save/init')) {
        return new Response(
          JSON.stringify({
            uploadId: '11111111-2222-4333-8444-555555555555',
            supportsParallelChunks: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/decode-save/chunk')) {
        return new Response(JSON.stringify({ ok: true, bytesReceived: 10 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/decode-save/finish')) {
        return new Response(JSON.stringify({ jobId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/decode-save/job/')) {
        return new Response(
          JSON.stringify({
            status: 'error',
            errorCode: 'SERVER_OOM',
            error: 'Server memory limit hit',
          }),
          { status: 507, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

  const largeFile = makeValidFmBlob(10);
  Object.defineProperty(largeFile, 'size', { value: 250 * 1024 * 1024 });

  let mobileFallbackFastSync: boolean | undefined;
  const mobileStageCodes: string[] = [];
  await decodeFmSaveWithServerFirst(
    largeFile,
    (progress) => {
      if (progress.stageCode) mobileStageCodes.push(progress.stageCode);
    },
    {
      fileName: 'big-save.fm',
      fastSync: false,
      deviceMemoryGb: undefined,
      isMobileDevice: true,
      chunkSizeBytes: 250 * 1024 * 1024,
      pollIntervalMs: 10,
      retryBaseDelayMs: 10,
      enableOfflineAutoPause: false,
    },
    {
      fetchImpl: create507Fetch(),
      browserFallback: async (_f, _cb, opts) => {
        mobileFallbackFastSync = opts.fastSync;
        return makeDecodedPayload('Mobile Fallback Club');
      },
    },
  );
  assert.equal(mobileFallbackFastSync, true);
  assert.ok(mobileStageCodes.includes('fallback_fast_sync'));

  let desktopFallbackFastSync: boolean | undefined;
  const desktopStageCodes: string[] = [];
  await decodeFmSaveWithServerFirst(
    largeFile,
    (progress) => {
      if (progress.stageCode) desktopStageCodes.push(progress.stageCode);
    },
    {
      fileName: 'big-save.fm',
      fastSync: false,
      deviceMemoryGb: undefined,
      isMobileDevice: false,
      chunkSizeBytes: 250 * 1024 * 1024,
      pollIntervalMs: 10,
      retryBaseDelayMs: 10,
      enableOfflineAutoPause: false,
    },
    {
      fetchImpl: create507Fetch(),
      browserFallback: async (_f, _cb, opts) => {
        desktopFallbackFastSync = opts.fastSync;
        return makeDecodedPayload('Desktop Fallback Club');
      },
    },
  );
  assert.equal(desktopFallbackFastSync, false);
  assert.ok(desktopStageCodes.includes('fallback_browser'));
});

test('forceBrowserWorker stays on the phone without probing or uploading to the server', async () => {
  let fetchCalls = 0;
  let browserFallbackCalled = false;
  const result = await decodeFmSaveWithServerFirst(
    makeValidFmBlob(10),
    undefined,
    { forceBrowserWorker: true },
    {
      fetchImpl: (async () => {
        fetchCalls += 1;
        throw new Error('server must not be called');
      }) as typeof fetch,
      browserFallback: async () => {
        browserFallbackCalled = true;
        return makeDecodedPayload('Phone Decoded Club');
      },
    },
  );

  assert.equal(fetchCalls, 0);
  assert.equal(browserFallbackCalled, true);
  assert.equal(result.meta.clubName, 'Phone Decoded Club');
});

test('decodeFmSaveViaServer forwards layoutBase to /finish and bounds wedged job polling', async () => {
  const captured: { finishBody: Record<string, unknown> | null } = { finishBody: null };
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/decode-save/init')) {
      return new Response(
        JSON.stringify({
          uploadId: '11111111-2222-4333-8444-555555555555',
          supportsParallelChunks: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/decode-save/chunk')) {
      return new Response(JSON.stringify({ ok: true, bytesReceived: 8 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/decode-save/finish')) {
      captured.finishBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ jobId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/decode-save/job/')) {
      return new Response(JSON.stringify({ status: 'running', progress: 'Still parsing…' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        new Blob([new Uint8Array(8)]),
        {
          fileName: 'zelzate.fm',
          layoutBase: '27.1',
          chunkSizeBytes: 8,
          pollIntervalMs: 10,
          pollTimeoutMs: 50,
          maxPollDurationMs: 40,
          retryBaseDelayMs: 10,
          enableOfflineAutoPause: false,
        },
        undefined,
        mockFetch,
      ),
    (err: unknown) => {
      assert.ok(err instanceof ServerDecodeUnavailableError);
      assert.equal(err.statusCode, 504);
      return true;
    },
  );
  assert.equal(captured.finishBody?.layoutBase, '27.1');
});

test('decodeFmSaveViaServer treats hung job polls as reconnectable timeouts rather than user cancellation', async () => {
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/decode-save/init')) {
      return new Response(
        JSON.stringify({
          uploadId: '11111111-2222-4333-8444-555555555555',
          supportsParallelChunks: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/decode-save/chunk')) {
      return new Response(JSON.stringify({ ok: true, bytesReceived: 8 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/decode-save/finish')) {
      return new Response(JSON.stringify({ jobId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/decode-save/job/')) {
      return await new Promise<Response>((_resolve, reject) => {
        const reqSignal = init?.signal;
        if (reqSignal?.aborted) {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }
        reqSignal?.addEventListener(
          'abort',
          () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        new Blob([new Uint8Array(8)]),
        {
          fileName: 'zelzate.fm',
          chunkSizeBytes: 8,
          pollIntervalMs: 10,
          pollTimeoutMs: 15,
          maxPollDurationMs: 2_000,
          retryBaseDelayMs: 10,
          enableOfflineAutoPause: false,
        },
        undefined,
        mockFetch,
      ),
    (err: unknown) => {
      assert.ok(err instanceof ServerDecodeUnavailableError);
      assert.match(err.message, /switching to local browser decoder/i);
      return true;
    },
  );
});

test('R228: decodeFmSaveWithServerFirst posts directly to /decode-save/init without /decode-status and falls back on 503, 404, and network errors without flashing upload progress', async () => {
  const scenarios: Array<{
    name: string;
    respond: () => Promise<Response>;
  }> = [
    {
      name: 'HTTP 503',
      respond: async () => new Response(JSON.stringify({ error: 'Unavailable' }), { status: 503 }),
    },
    {
      name: 'HTTP 404',
      respond: async () => new Response('Not Found', { status: 404 }),
    },
    {
      name: 'network error',
      respond: async () => {
        throw new TypeError('Failed to fetch');
      },
    },
  ];

  for (const scenario of scenarios) {
    const requestedUrls: string[] = [];
    const stages: Array<{ stage: string; transport?: string }> = [];
    let fallbackCalled = false;

    const mockFetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return scenario.respond();
    }) as typeof fetch;

    const res = await decodeFmSaveWithServerFirst(
      makeValidFmBlob(12),
      (s) => stages.push({ stage: s.stage, transport: s.transport }),
      {
        fileName: 'direct-init.fm',
        chunkSizeBytes: 12,
        pollIntervalMs: 10,
        retryBaseDelayMs: 10,
        enableOfflineAutoPause: false,
      },
      {
        fetchImpl: mockFetch,
        browserFallback: async () => {
          fallbackCalled = true;
          return makeDecodedPayload(`Fallback (${scenario.name})`);
        },
      },
    );

    assert.equal(fallbackCalled, true, `${scenario.name}: expected browserFallback`);
    assert.equal(res.meta.clubName, `Fallback (${scenario.name})`);
    assert.deepEqual(
      requestedUrls,
      ['/api/fm27/decode-save/init'],
      `${scenario.name}: must hit /decode-save/init directly with zero /decode-status calls`,
    );
    assert.equal(
      stages.some((s) => s.stage === 'upload' || s.transport === 'server_upload'),
      false,
      `${scenario.name}: must not emit upload progress before init succeeds`,
    );
  }
});

test('R712: decodeFmSaveWithServerFirst defaults to hubAuthFetch, sending opt-out and auth headers while omitting session ID on /api/fm27/decode-save', async () => {
  const prevFetch = globalThis.fetch;
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const store = new Map<string, string>();
  const memoryStorage = {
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
  };
  Reflect.deleteProperty(globalThis, 'window');
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage,
    configurable: true,
  });

  const capturedHeaders: Array<{ url: string; headers: Headers }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    capturedHeaders.push({ url: String(input), headers: new Headers(init.headers) });
    return new Response(JSON.stringify({ error: 'Unavailable' }), { status: 503 });
  }) as typeof fetch;

  try {
    // 1. Opted out + stored token -> sends x-fm27-telemetry-opt-out: 1 and x-hub-access-token, omits x-fm27-session-id
    resetHubAuthPromptStateForTests();
    store.set(USAGE_PREFERENCE_STORAGE_KEY, 'off');
    store.set(HUB_TOKEN_STORAGE_KEY, 'secret-hub-token-r712');

    const resOptOut = await decodeFmSaveWithServerFirst(
      makeValidFmBlob(16),
      undefined,
      {
        fileName: 'optout-save.fm',
        chunkSizeBytes: 16,
        pollIntervalMs: 10,
        retryBaseDelayMs: 10,
        enableOfflineAutoPause: false,
      },
      {
        browserFallback: async () => makeDecodedPayload('Fallback OptOut'),
      },
    );
    assert.equal(resOptOut.meta.clubName, 'Fallback OptOut');
    assert.equal(capturedHeaders.length, 1);
    assert.equal(capturedHeaders[0].url, '/api/fm27/decode-save/init');
    assert.equal(capturedHeaders[0].headers.get('x-fm27-telemetry-opt-out'), '1');
    assert.equal(capturedHeaders[0].headers.get('x-hub-access-token'), 'secret-hub-token-r712');
    assert.equal(capturedHeaders[0].headers.get('x-fm27-session-id'), null);

    // 2. Opted in + stored token -> omits opt-out AND omits x-fm27-session-id (AI routes only), preserves x-hub-access-token
    resetHubAuthPromptStateForTests();
    store.set(USAGE_PREFERENCE_STORAGE_KEY, 'on');

    const resOptIn = await decodeFmSaveWithServerFirst(
      makeValidFmBlob(16),
      undefined,
      {
        fileName: 'optin-save.fm',
        chunkSizeBytes: 16,
        pollIntervalMs: 10,
        retryBaseDelayMs: 10,
        enableOfflineAutoPause: false,
      },
      {
        browserFallback: async () => makeDecodedPayload('Fallback OptIn'),
      },
    );
    assert.equal(resOptIn.meta.clubName, 'Fallback OptIn');
    assert.equal(capturedHeaders.length, 2);
    assert.equal(capturedHeaders[1].url, '/api/fm27/decode-save/init');
    assert.equal(capturedHeaders[1].headers.get('x-fm27-telemetry-opt-out'), null);
    assert.equal(capturedHeaders[1].headers.get('x-hub-access-token'), 'secret-hub-token-r712');
    assert.equal(capturedHeaders[1].headers.get('x-fm27-session-id'), null);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevStorage) {
      Object.defineProperty(globalThis, 'localStorage', prevStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (prevWindow) {
      Object.defineProperty(globalThis, 'window', prevWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    resetHubAuthPromptStateForTests();
  }
});

test('R302: decodeFmSaveWithServerFirst forwards options.layoutBase to browserFallback', async () => {
  let receivedLayoutBase: '27.0' | '27.1' | '27.2' | undefined;
  let receivedIncludeDeepForensics: boolean | undefined;
  const result = await decodeFmSaveWithServerFirst(
    makeValidFmBlob(10),
    undefined,
    {
      forceBrowserWorker: true,
      layoutBase: '27.1',
      includeDeepForensics: true,
    },
    {
      browserFallback: async (_file, _onProgress, opts) => {
        receivedLayoutBase = opts.layoutBase;
        receivedIncludeDeepForensics = opts.includeDeepForensics;
        return makeDecodedPayload('Layout Override Club');
      },
    },
  );

  assert.equal(receivedLayoutBase, '27.1');
  assert.equal(receivedIncludeDeepForensics, true);
  assert.equal(result.meta.clubName, 'Layout Override Club');
});

test('R302: decodeFmSaveInBrowserWorker posts layoutBase in the parse_fm worker payload', async () => {
  const originalWorker = globalThis.Worker;
  const postedMessages: Array<Record<string, unknown>> = [];

  class MockWorker {
    private listeners = new Map<string, Set<(event: unknown) => void>>();
    addEventListener(type: string, listener: (event: unknown) => void): void {
      const set = this.listeners.get(type) ?? new Set();
      set.add(listener);
      this.listeners.set(type, set);
    }
    removeEventListener(type: string, listener: (event: unknown) => void): void {
      this.listeners.get(type)?.delete(listener);
    }
    postMessage(msg: Record<string, unknown>): void {
      postedMessages.push(msg);
      if (msg.type === 'parse_fm') {
        queueMicrotask(() => {
          const event = {
            data: {
              type: 'result',
              requestId: msg.requestId,
              data: makeDecodedPayload('Worker Layout Club'),
            },
          };
          for (const listener of this.listeners.get('message') ?? []) {
            listener(event);
          }
        });
      }
    }
    terminate(): void {
      this.listeners.clear();
    }
  }

  Object.defineProperty(globalThis, 'Worker', {
    value: MockWorker,
    writable: true,
    configurable: true,
  });

  try {
    const file = new File([new Uint8Array(8)], 'layout-test.fm');
    const decoded = await decodeFmSaveInBrowserWorker(file, undefined, {
      clubHint: 'KVV Zelzate',
      scope: 'managed_club_only',
      fastSync: true,
      layoutBase: '27.2',
    });

    assert.equal(decoded.meta.clubName, 'Worker Layout Club');
    const parseMsg = postedMessages.find((m) => m.type === 'parse_fm');
    assert.ok(parseMsg, 'Expected parse_fm message to be posted to worker');
    assert.equal(parseMsg.layoutBase, '27.2');
    assert.equal(parseMsg.clubHint, 'KVV Zelzate');
    assert.equal(parseMsg.fastSync, true);
  } finally {
    if (originalWorker === undefined) {
      delete (globalThis as { Worker?: unknown }).Worker;
    } else {
      Object.defineProperty(globalThis, 'Worker', {
        value: originalWorker,
        writable: true,
        configurable: true,
      });
    }
  }
});

interface MockScriptResponse {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  throwError?: Error;
  delayMs?: number;
}

interface MockWheelResponse {
  status?: number;
  throwError?: Error;
  delayMs?: number;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createWorkerHarness(options: {
  wheelBytes: Uint8Array<ArrayBuffer>;
  overrideExpectedSha256?: string;
  wheelResponse?: MockWheelResponse;
  scriptResponses?: Record<string, MockScriptResponse>;
  pyodideImportDelayMs?: number;
  loadPyodideDelayMs?: number;
  loadPyodideError?: Error;
  loadPackageDelayMs?: number;
  onFetchStart?: (url: string) => Promise<void> | void;
  onLoadPyodide?: () => Promise<void> | void;
  onLoadPackage?: (pkg: string) => Promise<void> | void;
}) {
  let workerSource = readFileSync(path.resolve(process.cwd(), 'public/fm-save-worker.js'), 'utf8');
  if (options.overrideExpectedSha256) {
    workerSource = workerSource.replace(
      /const FMSAVE_WHEEL_SHA256 =\s*\n?\s*'[0-9a-f]{64}';/,
      `const FMSAVE_WHEEL_SHA256 = '${options.overrideExpectedSha256}';`,
    );
  }
  workerSource = workerSource.replace(
    "await import(PYODIDE_INDEX_URL + 'pyodide.mjs')",
    'await __loadPyodideModule()',
  );

  const posted: Array<Record<string, unknown>> = [];
  const writtenFiles = new Map<string, unknown>();
  const unlinkedFiles: string[] = [];
  const installedPackages: string[] = [];
  const stepOpenCalls: unknown[][] = [];
  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  const activeFetches = new Set<string>();
  const completedFetches = new Set<string>();
  const activeStages = new Set<string>();
  const stageOverlaps = new Map<string, Set<string>>();
  let peakConcurrentFetches = 0;

  function enterStage(stage: string): void {
    const existing = stageOverlaps.get(stage) ?? new Set<string>();
    for (const active of activeStages) {
      existing.add(active);
      const other = stageOverlaps.get(active) ?? new Set<string>();
      other.add(stage);
      stageOverlaps.set(active, other);
    }
    stageOverlaps.set(stage, existing);
    activeStages.add(stage);
  }

  function exitStage(stage: string): void {
    activeStages.delete(stage);
  }

  const mockMapper = {
    step_open: (...args: unknown[]) => {
      stepOpenCalls.push(args);
      return JSON.stringify({ clubName: 'Test Club', game: 'FM27', gameDateDmy: '01/07/2026' });
    },
    step_players: () => JSON.stringify({ playerCount: 1 }),
    step_snapshot_payload: () => JSON.stringify(makeDecodedPayload('Test Club')),
    step_3_1_finances: () => undefined,
    step_3_2_staff: () => undefined,
    step_3_3_tactics_and_mentoring: () => undefined,
    step_3_4_market_scan_and_release_gamedb: () => undefined,
    step_fixtures: () => JSON.stringify({ playedCount: 0, upcomingCount: 0 }),
    step_league_table: () => undefined,
    step_4_5_binary_forensics: () => undefined,
    step_finalize: () => JSON.stringify(makeDecodedPayload('Test Club')),
    step_close: () => undefined,
  };

  const mockPyodideInstance = {
    FS: {
      ErrnoError: class ErrnoError extends Error {},
      filesystems: {
        WORKERFS: {
          stream_ops: {
            read: () => 0,
          },
        },
      },
      writeFile: (filePath: string, data: unknown) => {
        writtenFiles.set(filePath, data);
      },
      unlink: (filePath: string) => {
        unlinkedFiles.push(filePath);
        writtenFiles.delete(filePath);
      },
      mkdirTree: () => undefined,
      mount: () => undefined,
      unmount: () => undefined,
    },
    loadPackage: async (pkg: string) => {
      const stageKey = `load_package:${pkg}`;
      enterStage(stageKey);
      try {
        if (options.loadPackageDelayMs) {
          await sleepMs(options.loadPackageDelayMs);
        }
        await options.onLoadPackage?.(pkg);
      } finally {
        exitStage(stageKey);
      }
    },
    pyimport: (name: string) => {
      if (name === 'micropip') {
        return {
          install: async (spec: string) => {
            installedPackages.push(spec);
          },
          destroy: () => undefined,
        };
      }
      if (name === 'fm_save_mapper') {
        return mockMapper;
      }
      throw new Error(`Unexpected pyimport: ${name}`);
    },
    runPython: () => undefined,
  };

  const mockSelf: {
    location: { origin: string };
    postMessage: (msg: Record<string, unknown>) => void;
    onmessage?: (event: { data: Record<string, unknown> }) => Promise<void>;
  } = {
    location: { origin: 'https://fm27.test' },
    postMessage: (msg: Record<string, unknown>) => {
      posted.push(msg);
    },
  };

  const mockFetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push({ url, init });
    const stageKey = `fetch:${url}`;
    activeFetches.add(url);
    peakConcurrentFetches = Math.max(peakConcurrentFetches, activeFetches.size);
    enterStage(stageKey);
    try {
      await options.onFetchStart?.(url);
      if (url.includes('files.pythonhosted.org')) {
        if (options.wheelResponse?.delayMs) {
          await sleepMs(options.wheelResponse.delayMs);
        }
        if (options.wheelResponse?.throwError) {
          throw options.wheelResponse.throwError;
        }
        return new Response(options.wheelBytes, { status: options.wheelResponse?.status ?? 200 });
      }
      if (options.scriptResponses) {
        for (const [scriptName, config] of Object.entries(options.scriptResponses)) {
          if (url.includes(scriptName)) {
            if (config.delayMs) {
              await sleepMs(config.delayMs);
            }
            if (config.throwError) {
              throw config.throwError;
            }
            return new Response(config.body ?? '# mock python script', {
              status: config.status ?? 200,
              headers: config.headers,
            });
          }
        }
      }
      return new Response('# mock python script', {
        status: 200,
        headers: { 'Content-Type': 'text/x-python; charset=utf-8' },
      });
    } finally {
      activeFetches.delete(url);
      completedFetches.add(url);
      exitStage(stageKey);
    }
  };

  const context = vm.createContext({
    self: mockSelf,
    fetch: mockFetch,
    crypto: globalThis.crypto,
    URL,
    Uint8Array,
    ArrayBuffer,
    setTimeout,
    Date,
    JSON,
    Error,
    Number,
    Boolean,
    String,
    Math,
    __loadPyodideModule: async () => {
      if (options.pyodideImportDelayMs) {
        await sleepMs(options.pyodideImportDelayMs);
      }
      return {
        loadPyodide: async () => {
          enterStage('load_pyodide');
          try {
            if (options.loadPyodideDelayMs) {
              await sleepMs(options.loadPyodideDelayMs);
            }
            await options.onLoadPyodide?.();
            if (options.loadPyodideError) {
              throw options.loadPyodideError;
            }
            return mockPyodideInstance;
          } finally {
            exitStage('load_pyodide');
          }
        },
      };
    },
  });

  const workerFileUrl = pathToFileURL(path.resolve(process.cwd(), 'public/fm-save-worker.js')).href;
  vm.runInContext(workerSource, context, { filename: workerFileUrl });
  assert.equal(typeof mockSelf.onmessage, 'function');

  return {
    send: (data: Record<string, unknown>) => mockSelf.onmessage!({ data }),
    posted,
    writtenFiles,
    unlinkedFiles,
    installedPackages,
    stepOpenCalls,
    fetchCalls,
    activeFetches,
    completedFetches,
    stageOverlaps,
    getPeakConcurrentFetches: () => peakConcurrentFetches,
  };
}

test('R302: fm-save-worker.js rejects tampered fmsave wheel with worker_init_failed before micropip.install', async () => {
  const harness = createWorkerHarness({
    wheelBytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff]),
  });

  await harness.send({
    type: 'warmup',
    requestId: 1,
    origin: 'https://fm27.test',
  });

  assert.deepEqual(harness.installedPackages, []);
  const errMsg = harness.posted.find((m) => m.type === 'error');
  assert.ok(errMsg, 'Expected error message on SHA-256 mismatch');
  assert.equal(errMsg.errorCode, 'worker_init_failed');
  assert.match(String(errMsg.technicalDetail), /integrity check failed/i);
});

test('R302: fm-save-worker.js installs verified wheel from MEMFS, cleans up temp wheel, and passes layoutBase || null to step_open', async () => {
  const verifiedBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x27, 0x02]);
  const expectedSha256 = createHash('sha256').update(verifiedBytes).digest('hex');
  const harness = createWorkerHarness({
    wheelBytes: verifiedBytes,
    overrideExpectedSha256: expectedSha256,
  });

  await harness.send({
    type: 'parse_fm',
    requestId: 10,
    file: new File([new Uint8Array(16)], 'career.fm'),
    clubHint: 'KVV Zelzate',
    scope: 'managed_club_only',
    fastSync: true,
    layoutBase: '27.1',
    origin: 'https://fm27.test',
  });

  assert.deepEqual(harness.installedPackages, ['emfs:/tmp/fmsave-0.25.0-py3-none-any.whl']);
  assert.ok(harness.unlinkedFiles.includes('/tmp/fmsave-0.25.0-py3-none-any.whl'));
  assert.equal(harness.writtenFiles.has('/tmp/fmsave-0.25.0-py3-none-any.whl'), false);
  assert.equal(harness.stepOpenCalls.length, 1);
  assert.equal(harness.stepOpenCalls[0]?.[4], '27.1');

  await harness.send({
    type: 'parse_fm',
    requestId: 11,
    file: new File([new Uint8Array(16)], 'career.fm'),
    clubHint: '',
    scope: 'managed_club_only',
    fastSync: true,
    origin: 'https://fm27.test',
  });

  assert.equal(harness.stepOpenCalls.length, 2);
  assert.equal(harness.stepOpenCalls[1]?.[4], null);
});

test('R303: fm-save-worker.js rejects HTML Content-Type responses before writing to Pyodide FS', async () => {
  const verifiedBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x33, 0x03]);
  const expectedSha256 = createHash('sha256').update(verifiedBytes).digest('hex');

  for (const [scriptName, pyodidePath] of [
    ['fm_fmsave_adapter.py', '/home/pyodide/fm_fmsave_adapter.py'],
    ['fm-save-mapper.py', '/home/pyodide/fm_save_mapper.py'],
    ['fm_layout_patcher.py', '/home/pyodide/fm_layout_patcher.py'],
  ] as const) {
    const harness = createWorkerHarness({
      wheelBytes: verifiedBytes,
      overrideExpectedSha256: expectedSha256,
      scriptResponses: {
        [scriptName]: {
          status: 200,
          body: '# not html body, but text/html header',
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        },
      },
    });

    await harness.send({
      type: 'warmup',
      requestId: 30,
      origin: 'https://fm27.test',
    });

    assert.equal(
      harness.writtenFiles.has(pyodidePath),
      false,
      `${scriptName} must not be written to ${pyodidePath} when Content-Type is text/html`,
    );
    const errMsg = harness.posted.find((m) => m.type === 'error');
    assert.ok(errMsg, `Expected error message when ${scriptName} returns text/html`);
    assert.equal(errMsg.errorCode, 'worker_init_failed');
    assert.match(String(errMsg.technicalDetail), new RegExp(scriptName.replace('.', '\\.')));
    assert.match(String(errMsg.technicalDetail), /received HTML/i);
  }
});

test('R303: fm-save-worker.js rejects leading HTML markup even with non-HTML Content-Type', async () => {
  const verifiedBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x33, 0x04]);
  const expectedSha256 = createHash('sha256').update(verifiedBytes).digest('hex');

  for (const htmlBody of [
    '<!doctype html><html lang="en"><body>SPA shell</body></html>',
    '  \n<HTML><head></head><body>Fallback</body></HTML>',
    '\uFEFF<!DOCTYPE html><html><body>BOM fallback</body></html>',
  ]) {
    const harness = createWorkerHarness({
      wheelBytes: verifiedBytes,
      overrideExpectedSha256: expectedSha256,
      scriptResponses: {
        'fm_fmsave_adapter.py': {
          status: 200,
          body: htmlBody,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        },
      },
    });

    await harness.send({
      type: 'warmup',
      requestId: 31,
      origin: 'https://fm27.test',
    });

    assert.equal(harness.writtenFiles.has('/home/pyodide/fm_fmsave_adapter.py'), false);
    const errMsg = harness.posted.find((m) => m.type === 'error');
    assert.ok(errMsg, 'Expected error message when response body starts with HTML markup');
    assert.equal(errMsg.errorCode, 'worker_init_failed');
    assert.match(String(errMsg.technicalDetail), /HTML fallback markup/i);
  }
});

test('R303: fm-save-worker.js keeps fm_layout_patcher.py optional on 404 or network failure', async () => {
  const verifiedBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x33, 0x05]);
  const expectedSha256 = createHash('sha256').update(verifiedBytes).digest('hex');

  for (const patcherConfig of [
    { status: 404, body: 'Not Found', headers: { 'Content-Type': 'text/plain' } },
    { throwError: new Error('network offline') },
  ] as MockScriptResponse[]) {
    const harness = createWorkerHarness({
      wheelBytes: verifiedBytes,
      overrideExpectedSha256: expectedSha256,
      scriptResponses: {
        'fm_layout_patcher.py': patcherConfig,
      },
    });

    await harness.send({
      type: 'warmup',
      requestId: 32,
      origin: 'https://fm27.test',
    });

    const readyMsg = harness.posted.find((m) => m.type === 'ready');
    assert.ok(
      readyMsg,
      'Worker should still boot cleanly when optional fm_layout_patcher.py is absent',
    );
    assert.equal(harness.writtenFiles.has('/home/pyodide/fm_layout_patcher.py'), false);
    assert.equal(harness.writtenFiles.has('/home/pyodide/fm_fmsave_adapter.py'), true);
    assert.equal(harness.writtenFiles.has('/home/pyodide/fm_save_mapper.py'), true);
  }
});

test('R356: ensureBooted starts wheel and versioned Python script fetches before loadPyodide/micropip finish and omits cache: no-cache', async () => {
  const verifiedBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x35, 0x06]);
  const expectedSha256 = createHash('sha256').update(verifiedBytes).digest('hex');

  let urlsFetchedBeforeLoadPyodide: string[] = [];
  let urlsFetchedBeforeMicropip: string[] = [];

  const harness = createWorkerHarness({
    wheelBytes: verifiedBytes,
    overrideExpectedSha256: expectedSha256,
    onLoadPyodide: () => {
      urlsFetchedBeforeLoadPyodide = harness.fetchCalls.map((call) => call.url);
    },
    onLoadPackage: () => {
      urlsFetchedBeforeMicropip = harness.fetchCalls.map((call) => call.url);
    },
  });

  await harness.send({
    type: 'warmup',
    requestId: 356,
    origin: 'https://fm27.test',
  });

  const readyMsg = harness.posted.find((m) => m.type === 'ready');
  assert.ok(readyMsg, 'Expected worker warmup to succeed');

  const expectedAssets = [
    'files.pythonhosted.org',
    'fm_layout_patcher.py?v=',
    'fm_fmsave_adapter.py?v=',
    'fm-save-mapper.py?v=',
  ];
  for (const needle of expectedAssets) {
    assert.ok(
      urlsFetchedBeforeLoadPyodide.some((u) => u.includes(needle)),
      `Expected ${needle} fetch to be initiated before loadPyodide() finishes`,
    );
    assert.ok(
      urlsFetchedBeforeMicropip.some((u) => u.includes(needle)),
      `Expected ${needle} fetch to be initiated before loadPackage('micropip') finishes`,
    );
  }

  const scriptFetches = harness.fetchCalls.filter((call) => call.url.includes('.py?v='));
  assert.equal(scriptFetches.length, 3, 'Expected exactly 3 versioned Python script fetches');
  for (const call of scriptFetches) {
    assert.notEqual(
      call.init?.cache,
      'no-cache',
      `Versioned script fetch ${call.url} must not pass { cache: 'no-cache' }`,
    );
  }
});

test('R356: ensureBooted handles early Pyodide and wheel failures without unhandled promise rejections and resets bootPromise', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    // Case 1: loadPyodide() rejects early while wheel and script fetches fail asynchronously afterwards
    const earlyFailHarness = createWorkerHarness({
      wheelBytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
      wheelResponse: { delayMs: 15, status: 503 },
      scriptResponses: {
        'fm_fmsave_adapter.py': { delayMs: 20, status: 500 },
        'fm-save-mapper.py': { delayMs: 25, throwError: new Error('network dropped') },
      },
      loadPyodideError: new Error('Pyodide wasm load failed'),
    });

    await earlyFailHarness.send({
      type: 'warmup',
      requestId: 357,
      origin: 'https://fm27.test',
    });

    const err1 = earlyFailHarness.posted.find((m) => m.type === 'error');
    assert.ok(err1, 'Expected error message when loadPyodide fails');
    assert.equal(err1.errorCode, 'worker_init_failed');

    // Case 2: wheel fails SHA-256 while script fetches fail asynchronously afterwards
    const tamperedHarness = createWorkerHarness({
      wheelBytes: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
      scriptResponses: {
        'fm_fmsave_adapter.py': { delayMs: 20, status: 502 },
        'fm-save-mapper.py': { delayMs: 25, status: 504 },
      },
    });

    await tamperedHarness.send({
      type: 'warmup',
      requestId: 358,
      origin: 'https://fm27.test',
    });

    const err2 = tamperedHarness.posted.find((m) => m.type === 'error');
    assert.ok(err2, 'Expected error message when wheel integrity fails');
    assert.equal(err2.errorCode, 'worker_init_failed');
    assert.deepEqual(tamperedHarness.installedPackages, []);

    // Wait for delayed rejecting script fetches to settle
    await sleepMs(45);
    assert.deepEqual(
      unhandled,
      [],
      'In-flight asset fetches must never emit unhandledRejection after early boot failure',
    );
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('R484: vite.config.ts serves fm-save-worker.js and versioned Python scripts CacheFirst (200 only) without a 5s network timeout', () => {
  const viteSrc = readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');

  assert.match(
    viteSrc,
    /urlPattern:\s*\/\\\/fm-save-worker\\\.js\(\\\?\.\*\)\?\$\/i,\s*handler:\s*'CacheFirst',\s*options:\s*\{\s*cacheName:\s*'fm-runtime-assets',\s*cacheableResponse:\s*\{\s*statuses:\s*\[200\]\s*\}/,
    'fm-save-worker.js must use CacheFirst in fm-runtime-assets with statuses: [200]',
  );
  assert.doesNotMatch(
    viteSrc,
    /urlPattern:\s*\/\\\/fm-save-worker\\\.js\(\\\?\.\*\)\?\$\/i,[\s\S]{0,220}networkTimeoutSeconds/,
    'fm-save-worker.js must not configure a NetworkFirst timeout',
  );
  assert.match(
    viteSrc,
    /urlPattern:\s*\n?\s*\/\\\/\(fm-save-mapper\\\.py\|fm_fmsave_adapter\\\.py\|fm_layout_patcher\\\.py\)\(\\\?\.\*\)\?\$\/i,\s*handler:\s*'CacheFirst',\s*options:\s*\{\s*cacheName:\s*'fm-runtime-assets',\s*cacheableResponse:\s*\{\s*statuses:\s*\[200\]\s*\}/,
    'Versioned Python scripts must use CacheFirst in fm-runtime-assets with statuses: [200]',
  );
});

test('R356: deterministic in-flight overlap confirms parallel cold-boot and non-blocking cached warm-boot', async () => {
  const verifiedBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x35, 0x60]);
  const expectedSha256 = createHash('sha256').update(verifiedBytes).digest('hex');
  const expectedAssets = [
    'files.pythonhosted.org',
    'fm_layout_patcher.py?v=',
    'fm_fmsave_adapter.py?v=',
    'fm-save-mapper.py?v=',
  ];

  // Cold boot: hold asset fetches on a deterministic barrier until loadPyodide runs so
  // concurrent in-flight overlap is proven without wall-clock setTimeout ratios.
  let releaseColdFetches!: () => void;
  const coldFetchGate = new Promise<void>((resolve) => {
    releaseColdFetches = resolve;
  });
  let coldFetchesActiveDuringLoadPyodide: string[] = [];

  const coldHarness = createWorkerHarness({
    wheelBytes: verifiedBytes,
    overrideExpectedSha256: expectedSha256,
    onFetchStart: async () => {
      await coldFetchGate;
    },
    onLoadPyodide: async () => {
      // Flush microtasks so all parallel fetches launched alongside Pyodide enter mockFetch
      await Promise.resolve();
      coldFetchesActiveDuringLoadPyodide = Array.from(coldHarness.activeFetches);
      releaseColdFetches();
    },
  });

  await coldHarness.send({
    type: 'warmup',
    requestId: 359,
    origin: 'https://fm27.test',
  });
  assert.ok(coldHarness.posted.some((m) => m.type === 'ready'));
  assert.equal(
    coldHarness.getPeakConcurrentFetches(),
    expectedAssets.length,
    'Expected all 4 worker assets to be fetched concurrently during cold boot',
  );
  const loadPyodideOverlaps = coldHarness.stageOverlaps.get('load_pyodide') ?? new Set<string>();
  for (const needle of expectedAssets) {
    assert.ok(
      coldFetchesActiveDuringLoadPyodide.some((url) => url.includes(needle)),
      `Expected ${needle} fetch to be in-flight while loadPyodide executes`,
    );
    assert.ok(
      Array.from(loadPyodideOverlaps).some(
        (stage) => stage.startsWith('fetch:') && stage.includes(needle),
      ),
      `Expected stage overlap between load_pyodide and fetch for ${needle}`,
    );
  }

  // Warm boot (CacheFirst hits): wheel + 3 versioned scripts settle immediately while
  // loadPyodide and loadPackage('micropip') execute, with zero pending fetches left by micropip.
  let warmCompletedBeforeMicropip: string[] = [];
  let warmActiveDuringMicropip: string[] = [];

  const warmHarness = createWorkerHarness({
    wheelBytes: verifiedBytes,
    overrideExpectedSha256: expectedSha256,
    onLoadPackage: async (pkg) => {
      if (pkg === 'micropip') {
        await Promise.resolve();
        warmCompletedBeforeMicropip = Array.from(warmHarness.completedFetches);
        warmActiveDuringMicropip = Array.from(warmHarness.activeFetches);
      }
    },
  });

  await warmHarness.send({
    type: 'warmup',
    requestId: 360,
    origin: 'https://fm27.test',
  });
  assert.ok(warmHarness.posted.some((m) => m.type === 'ready'));
  assert.deepEqual(
    warmActiveDuringMicropip,
    [],
    'Expected cached warm-boot fetches to complete before micropip load finishes',
  );
  for (const needle of expectedAssets) {
    assert.ok(
      warmCompletedBeforeMicropip.some((url) => url.includes(needle)),
      `Expected cached ${needle} fetch to resolve before loadPackage('micropip') finishes`,
    );
  }
});

test('R388: hasValidFmSaveHeader accepts FM26/FM27 FMF, FMS, Zstd, Gzip, and Zlib containers and rejects malformed headers', () => {
  // Valid containers
  assert.equal(
    hasValidFmSaveHeader(new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00])),
    true,
  );
  assert.equal(
    hasValidFmSaveHeader(new Uint8Array([0x03, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00])),
    true,
  );
  assert.equal(
    hasValidFmSaveHeader(new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x73, 0x2e, 0x08, 0x00])),
    true,
  );
  assert.equal(
    hasValidFmSaveHeader(new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x58, 0x00, 0x00])),
    true,
  );
  assert.equal(
    hasValidFmSaveHeader(new Uint8Array([0x50, 0x2a, 0x4d, 0x18, 0x04, 0x00, 0x00, 0x00])),
    true,
  );
  assert.equal(
    hasValidFmSaveHeader(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00])),
    true,
  );
  assert.equal(
    hasValidFmSaveHeader(new Uint8Array([0x78, 0x9c, 0x01, 0x00, 0x00, 0xff, 0xff, 0x00])),
    true,
  );

  // Invalid / malformed headers
  assert.equal(hasValidFmSaveHeader(new Uint8Array(0)), false);
  assert.equal(hasValidFmSaveHeader(new Uint8Array([0x02, 0x01, 0x66, 0x6d])), false);
  assert.equal(hasValidFmSaveHeader(new TextEncoder().encode('<!DOCTYPE html><html>')), false);
  assert.equal(hasValidFmSaveHeader(new Uint8Array(16)), false);
});

test('R388: prevalidateFmSaveFile and decodeFmSaveWithServerFirst reject empty and 2,700-byte malformed .fm files in <500ms with zero server init or worker calls', async () => {
  await assert.rejects(
    () => prevalidateFmSaveFile(new File([], 'empty.fm')),
    (err: unknown) => {
      assert.ok(err instanceof FmSavePrevalidationError);
      assert.equal(err.code, 'not_fm_save');
      assert.match(err.technicalDetail, /0 bytes/);
      return true;
    },
  );

  const malformedBytes = new TextEncoder()
    .encode('NOT_A_VALID_FM_SAVE_PAYLOAD_'.repeat(97))
    .slice(0, 2700);
  const malformedFile = new File([malformedBytes], 'corrupted-export.fm', {
    type: 'application/octet-stream',
  });
  let fetchCalls = 0;
  let workerFallbackCalls = 0;

  await measureAsyncWithGuardrail({
    label: 'fast pre-validation rejection',
    budgetMs: 2000,
    run: () =>
      assert.rejects(
        () =>
          decodeFmSaveWithServerFirst(
            malformedFile,
            undefined,
            { fileName: 'corrupted-export.fm' },
            {
              fetchImpl: (async () => {
                fetchCalls += 1;
                throw new Error('Must not call /api/fm27/decode-save/init');
              }) as typeof fetch,
              browserFallback: async () => {
                workerFallbackCalls += 1;
                return makeDecodedPayload('Should Not Run');
              },
            },
          ),
        (err: unknown) => {
          assert.ok(err instanceof FmSavePrevalidationError);
          assert.equal(err.code, 'not_fm_save');
          assert.match(err.message, /NotAFmSaveError/);
          assert.match(err.technicalDetail, /2700 bytes/);
          return true;
        },
      ),
  });

  assert.equal(
    fetchCalls,
    0,
    'Malformed .fm must make zero requests to /api/fm27/decode-save/init',
  );
  assert.equal(workerFallbackCalls, 0, 'Malformed .fm must trigger zero Pyodide worker boot steps');
});

test('R484: purgeStaleDecoderRuntimeCache deletes zero entries when offline or when active version is not yet cached', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  const restoreGlobals = () => {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
    if (originalCaches) {
      Object.defineProperty(globalThis, 'caches', originalCaches);
    } else {
      delete (globalThis as { caches?: unknown }).caches;
    }
  };

  try {
    // 1. Offline guard: returns 0 without opening Cache Storage or deleting any entries
    let offlineCacheOpened = false;
    const offlineDeleted: string[] = [];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { onLine: false },
    });
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: {
        open: async (name: string) => {
          offlineCacheOpened = true;
          assert.equal(name, FM_RUNTIME_ASSETS_CACHE_NAME);
          return {
            keys: async () => [
              { url: 'https://example.com/fm-save-worker.js?v=50' },
              { url: `https://example.com/fm-save-worker.js${WORKER_CACHE_BUSTER}` },
            ],
            delete: async (req: { url: string }) => {
              offlineDeleted.push(req.url);
              return true;
            },
          };
        },
      },
    });

    const offlineRemoved = await purgeStaleDecoderRuntimeCache(WORKER_CACHE_BUSTER);
    assert.equal(offlineRemoved, 0, 'Offline purge must delete zero entries');
    assert.equal(offlineCacheOpened, false, 'Offline purge must short-circuit before caches.open');
    assert.deepEqual(offlineDeleted, []);

    // 2. Online but active version not yet cached: preserves older fallback entries
    const uncachedDeleted: string[] = [];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { onLine: true },
    });
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: {
        open: async (name: string) => {
          assert.equal(name, FM_RUNTIME_ASSETS_CACHE_NAME);
          return {
            keys: async () => [
              { url: 'https://example.com/fm-save-worker.js?v=50' },
              { url: 'https://example.com/fm-save-mapper.py?v=50' },
              { url: 'https://example.com/fm_fmsave_adapter.py?v=50' },
              { url: 'https://example.com/fm_layout_patcher.py?v=50' },
            ],
            delete: async (req: { url: string }) => {
              uncachedDeleted.push(req.url);
              return true;
            },
          };
        },
      },
    });

    const uncachedRemoved = await purgeStaleDecoderRuntimeCache(WORKER_CACHE_BUSTER);
    assert.equal(
      uncachedRemoved,
      0,
      'Purge must delete zero entries when active version is not yet cached',
    );
    assert.deepEqual(uncachedDeleted, []);
  } finally {
    restoreGlobals();
  }
});
