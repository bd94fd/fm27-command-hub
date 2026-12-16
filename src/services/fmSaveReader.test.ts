import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkServerDecodeStatus,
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
