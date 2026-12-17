import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {
  checkServerDecodeStatus,
  decodeFmSaveInBrowserWorker,
  decodeFmSaveViaServer,
  decodeFmSaveWithServerFirst,
  ServerDecodeUnavailableError,
} from './fmSaveReader.ts';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator.ts';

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

test('checkServerDecodeStatus returns runtime metadata when available and false on HTTP or network errors', async () => {
  const ok = await checkServerDecodeStatus(
    async () =>
      new Response(
        JSON.stringify({
          serverDecodeAvailable: true,
          pythonVersion: '3.11.9',
          fmsaveVersion: '0.14.4',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  );
  assert.deepEqual(ok, {
    serverDecodeAvailable: true,
    pythonVersion: '3.11.9',
    fmsaveVersion: '0.14.4',
  });

  const down = await checkServerDecodeStatus(async () => new Response('err', { status: 503 }));
  assert.equal(down.serverDecodeAvailable, false);

  const networkFail = await checkServerDecodeStatus(async () => {
    throw new Error('offline');
  });
  assert.equal(networkFail.serverDecodeAvailable, false);
});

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
    new Blob([new Uint8Array(10)]),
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

  const largeFile = new Blob([new Uint8Array(10)]);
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
    new Blob([new Uint8Array(10)]),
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
      new Blob([new Uint8Array(12)]),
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

test('R302: decodeFmSaveWithServerFirst forwards options.layoutBase to browserFallback', async () => {
  let receivedLayoutBase: '27.0' | '27.1' | '27.2' | undefined;
  const result = await decodeFmSaveWithServerFirst(
    new Blob([new Uint8Array(10)]),
    undefined,
    {
      forceBrowserWorker: true,
      layoutBase: '27.1',
    },
    {
      browserFallback: async (_file, _onProgress, opts) => {
        receivedLayoutBase = opts.layoutBase;
        return makeDecodedPayload('Layout Override Club');
      },
    },
  );

  assert.equal(receivedLayoutBase, '27.1');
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
}

function createWorkerHarness(options: {
  wheelBytes: Uint8Array<ArrayBuffer>;
  overrideExpectedSha256?: string;
  scriptResponses?: Record<string, MockScriptResponse>;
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
    loadPackage: async () => undefined,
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

  const mockFetch = async (input: string | URL) => {
    const url = String(input);
    if (url.includes('files.pythonhosted.org')) {
      return new Response(options.wheelBytes, { status: 200 });
    }
    if (options.scriptResponses) {
      for (const [scriptName, config] of Object.entries(options.scriptResponses)) {
        if (url.includes(scriptName)) {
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
    __loadPyodideModule: async () => ({
      loadPyodide: async () => mockPyodideInstance,
    }),
  });

  vm.runInContext(workerSource, context, { filename: 'public/fm-save-worker.js' });
  assert.equal(typeof mockSelf.onmessage, 'function');

  return {
    send: (data: Record<string, unknown>) => mockSelf.onmessage!({ data }),
    posted,
    writtenFiles,
    unlinkedFiles,
    installedPackages,
    stepOpenCalls,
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

  assert.deepEqual(harness.installedPackages, ['emfs:/tmp/fmsave-0.18.6-py3-none-any.whl']);
  assert.ok(harness.unlinkedFiles.includes('/tmp/fmsave-0.18.6-py3-none-any.whl'));
  assert.equal(harness.writtenFiles.has('/tmp/fmsave-0.18.6-py3-none-any.whl'), false);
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
