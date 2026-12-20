import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createUploadController,
  decodeFmSaveViaServer,
  ServerDecodeUnavailableError,
  type FmSaveProgressStage,
} from './fmSaveReader.ts';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator.ts';

function makeDecodedStub(clubName = 'KVV Zelzate'): DecodedFmSavePayload {
  return {
    meta: {
      clubName,
      gameDateDmy: '14/03/2027',
      filename: 'auto save.fm',
    },
    players: [],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    warnings: [],
  } as unknown as DecodedFmSavePayload;
}

const VALID_FMF_HEADER = [0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00] as const;

function makePayloadBlob(sizeBytes = 30): Blob {
  const buf = new Uint8Array(sizeBytes);
  for (let i = 0; i < sizeBytes; i++) buf[i] = i % 251;
  if (sizeBytes >= VALID_FMF_HEADER.length) {
    buf.set(VALID_FMF_HEADER, 0);
  }
  return new Blob([buf]);
}

function makeAbortAwarePendingFetch(signal?: AbortSignal | null): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const onAbort = () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      reject(err);
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeHappyServerMock(
  overrides: (
    url: string,
    method: string,
    init?: RequestInit,
  ) => Promise<Response> | Response | null = () => null,
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const custom = overrides(url, method, init);
    if (custom) return custom;

    if (url.endsWith('/api/fm27/decode-save/init')) {
      return jsonResponse({
        uploadId: '11111111-2222-4333-8444-555555555555',
        supportsParallelChunks: true,
        holdTtlMs: 900_000,
      });
    }
    if (url.endsWith('/api/fm27/decode-save/chunk')) {
      return jsonResponse({ ok: true });
    }
    if (url.includes('/api/fm27/decode-save/upload/') && method === 'DELETE') {
      return jsonResponse({ ok: true });
    }
    if (url.endsWith('/api/fm27/decode-save/finish')) {
      return jsonResponse({ jobId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' });
    }
    if (url.includes('/api/fm27/decode-save/job/')) {
      return jsonResponse({ status: 'done', payload: makeDecodedStub() });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
}

test('R589: readBlobChunkWithTimeout handles caller abort, pause abort, read error, and timeout + stall tip', async (t) => {
  // 1. Mid-read caller abort
  {
    const abortCtrl = new AbortController();
    const hangingBlob = {
      size: 10,
      slice: () => ({
        arrayBuffer: () =>
          new Promise<ArrayBuffer>(() => {
            queueMicrotask(() => abortCtrl.abort());
          }),
      }),
    } as unknown as Blob;

    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          hangingBlob,
          { chunkSizeBytes: 10, uploadConcurrency: 1, enableOfflineAutoPause: false },
          undefined,
          makeHappyServerMock(),
          abortCtrl.signal,
        ),
      /CANCELLED_BY_USER/,
    );
  }

  // 2. Mid-read pause abort -> resume -> succeeds on second read
  {
    const ctrl = createUploadController();
    let reads = 0;
    const pauseOnceBlob = {
      size: 10,
      slice: () => ({
        arrayBuffer: () => {
          reads += 1;
          if (reads === 1) {
            return new Promise<ArrayBuffer>(() => {
              queueMicrotask(() => {
                ctrl.pause('manual');
                setTimeout(() => ctrl.resume(), 15);
              });
            });
          }
          return Promise.resolve(new Uint8Array(10).buffer);
        },
      }),
    } as unknown as Blob;

    const result = await decodeFmSaveViaServer(
      pauseOnceBlob,
      {
        chunkSizeBytes: 10,
        uploadConcurrency: 1,
        uploadControl: ctrl,
        enableOfflineAutoPause: false,
      },
      undefined,
      makeHappyServerMock((url) => {
        if (url.endsWith('/status')) {
          return jsonResponse({ bytesReceived: 0, receivedOffsets: [] });
        }
        return null;
      }),
    );
    assert.equal(result.meta.clubName, 'KVV Zelzate');
    assert.equal(reads, 2);
  }

  // 3. Blob arrayBuffer() rejection -> descriptive cloud-storage read error + cleanup DELETE rejection swallowed
  {
    let deleteAttempted = false;
    const failingBlob = {
      size: 10,
      slice: () => ({
        arrayBuffer: () => Promise.reject(new Error('ERR_UPLOAD_FILE_CHANGED')),
      }),
    } as unknown as Blob;

    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          failingBlob,
          { chunkSizeBytes: 10, uploadConcurrency: 1, enableOfflineAutoPause: false },
          undefined,
          makeHappyServerMock((url, method) => {
            if (url.includes('/upload/') && method === 'DELETE') {
              deleteAttempted = true;
              return Promise.reject(new Error('DELETE network failure'));
            }
            return null;
          }),
        ),
      /ERR_UPLOAD_FILE_CHANGED/,
    );
    assert.equal(deleteAttempted, true);
  }

  // 4. Mid-read timeout + stall tip using mock timers
  {
    const stages: FmSaveProgressStage[] = [];
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      let onReadEntered!: () => void;
      const readEntered = new Promise<void>((r) => {
        onReadEntered = r;
      });
      const neverResolvingBlob = {
        size: 10,
        slice: () => ({
          arrayBuffer: () => {
            onReadEntered();
            return new Promise<ArrayBuffer>(() => {});
          },
        }),
      } as unknown as Blob;

      const promise = decodeFmSaveViaServer(
        neverResolvingBlob,
        {
          chunkSizeBytes: 10,
          uploadConcurrency: 1,
          stallTipThresholdMs: 50,
          enableOfflineAutoPause: false,
        },
        (s) => stages.push(s),
        makeHappyServerMock(),
      );

      await readEntered;
      t.mock.timers.tick(60); // trigger stall tip
      t.mock.timers.tick(30_000); // trigger SERVER_CHUNK_READ_TIMEOUT_MS

      await assert.rejects(() => promise, /file read timed out/i);
      assert.ok(stages.some((s) => s.stallTipVisible === true));
    } finally {
      t.mock.timers.reset();
    }
  }
});

test('R589: sleepWithAbort handles caller abort and pause abort during chunk retry backoff', async () => {
  // 1. Caller abort during retry sleep
  {
    const abortCtrl = new AbortController();
    let chunkCalls = 0;
    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          makePayloadBlob(10),
          {
            chunkSizeBytes: 10,
            uploadConcurrency: 1,
            retryBaseDelayMs: 500,
            enableOfflineAutoPause: false,
          },
          undefined,
          makeHappyServerMock((url) => {
            if (url.endsWith('/chunk')) {
              chunkCalls += 1;
              setTimeout(() => abortCtrl.abort(), 15);
              return jsonResponse({ error: 'busy' }, 503);
            }
            return null;
          }),
          abortCtrl.signal,
        ),
      /CANCELLED_BY_USER/,
    );
    assert.equal(chunkCalls, 1);
  }

  // 2. Pause abort during retry sleep -> resume -> succeeds
  {
    const ctrl = createUploadController();
    let chunkCalls = 0;
    const result = await decodeFmSaveViaServer(
      makePayloadBlob(10),
      {
        chunkSizeBytes: 10,
        uploadConcurrency: 1,
        retryBaseDelayMs: 500,
        uploadControl: ctrl,
        enableOfflineAutoPause: false,
      },
      undefined,
      makeHappyServerMock((url) => {
        if (url.endsWith('/chunk')) {
          chunkCalls += 1;
          if (chunkCalls === 1) {
            setTimeout(() => {
              ctrl.pause('manual');
              setTimeout(() => ctrl.resume(), 15);
            }, 15);
            return jsonResponse({ error: 'busy' }, 503);
          }
          return jsonResponse({ ok: true });
        }
        if (url.endsWith('/status')) {
          return jsonResponse({ bytesReceived: 0, receivedOffsets: [] });
        }
        return null;
      }),
    );
    assert.equal(result.meta.clubName, 'KVV Zelzate');
    assert.equal(chunkCalls, 2);
  }
});

test('R589: onBrowserOffline auto-pauses and onBrowserOnline auto-resumes; fetchOrThrowUnavailable handles abort, pause-abort, and timeout', async (t) => {
  // 1. Browser offline/online events via injectable EventTarget
  {
    const netEvents = new EventTarget();
    const ctrl = createUploadController();
    let chunkCalls = 0;
    const result = await decodeFmSaveViaServer(
      makePayloadBlob(20),
      {
        chunkSizeBytes: 10,
        uploadConcurrency: 1,
        uploadControl: ctrl,
        enableOfflineAutoPause: true,
        networkEvents: netEvents,
        isOffline: () => false,
      },
      undefined,
      makeHappyServerMock((url) => {
        if (url.endsWith('/chunk')) {
          chunkCalls += 1;
          if (chunkCalls === 1) {
            netEvents.dispatchEvent(new Event('offline'));
            setTimeout(() => netEvents.dispatchEvent(new Event('online')), 20);
          }
          return jsonResponse({ ok: true });
        }
        if (url.endsWith('/status')) {
          return jsonResponse({ receivedOffsets: [0] });
        }
        return null;
      }),
    );
    assert.equal(result.meta.clubName, 'KVV Zelzate');
    assert.equal(chunkCalls, 2);
  }

  // 2. fetchOrThrowUnavailable caller abort on /init
  {
    const abortCtrl = new AbortController();
    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          makePayloadBlob(10),
          { chunkSizeBytes: 10, enableOfflineAutoPause: false },
          undefined,
          makeHappyServerMock((url, _method, init) => {
            if (url.endsWith('/init')) {
              queueMicrotask(() => abortCtrl.abort());
              return makeAbortAwarePendingFetch(init?.signal);
            }
            return null;
          }),
          abortCtrl.signal,
        ),
      /CANCELLED_BY_USER/,
    );
  }

  // 3. fetchOrThrowUnavailable pause-abort during /status reconciliation -> loops as still_offline until resumed
  {
    const ctrl = createUploadController();
    let statusCalls = 0;
    let chunkCalls = 0;
    const result = await decodeFmSaveViaServer(
      makePayloadBlob(20),
      {
        chunkSizeBytes: 10,
        uploadConcurrency: 1,
        uploadControl: ctrl,
        enableOfflineAutoPause: false,
      },
      undefined,
      makeHappyServerMock((url, _method, init) => {
        if (url.endsWith('/chunk')) {
          chunkCalls += 1;
          if (chunkCalls === 1) {
            ctrl.pause('manual');
            setTimeout(() => ctrl.resume(), 15);
          }
          return jsonResponse({ ok: true });
        }
        if (url.endsWith('/status')) {
          statusCalls += 1;
          if (statusCalls === 1) {
            // Re-pause mid-status fetch to trigger onPauseAbort in fetchOrThrowUnavailable
            queueMicrotask(() => {
              ctrl.pause('manual');
              setTimeout(() => ctrl.resume(), 15);
            });
            return makeAbortAwarePendingFetch(init?.signal);
          }
          return jsonResponse({ receivedOffsets: [0] });
        }
        return null;
      }),
    );
    assert.equal(result.meta.clubName, 'KVV Zelzate');
    assert.equal(statusCalls, 2);
  }

  // 4. fetchOrThrowUnavailable timeout on /init via mock timers
  {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      let onInitEntered!: () => void;
      const initEntered = new Promise<void>((r) => {
        onInitEntered = r;
      });
      const promise = decodeFmSaveViaServer(
        makePayloadBlob(10),
        { chunkSizeBytes: 10, enableOfflineAutoPause: false },
        undefined,
        makeHappyServerMock((url, _method, init) => {
          if (url.endsWith('/init')) {
            onInitEntered();
            return makeAbortAwarePendingFetch(init?.signal);
          }
          return null;
        }),
      );

      await initEntered;
      t.mock.timers.tick(20_000); // > SERVER_INIT_TIMEOUT_MS
      await assert.rejects(() => promise, ServerDecodeUnavailableError);
    } finally {
      t.mock.timers.reset();
    }
  }
});

test('R589: reconcileWithServerStatus covers receivedRanges, bytesReceived, offline catch, transient 5xx, and non-OK errors', async () => {
  const runStatusScenario = async (
    statusHandler: (callIndex: number) => Promise<Response> | Response,
    options: { isOffline?: () => boolean; enableOfflineAutoPause?: boolean } = {},
  ) => {
    const ctrl = createUploadController();
    let chunkCalls = 0;
    let statusCalls = 0;
    const uploadedOffsets: number[] = [];

    const result = await decodeFmSaveViaServer(
      makePayloadBlob(30),
      {
        chunkSizeBytes: 10,
        uploadConcurrency: 1,
        uploadControl: ctrl,
        enableOfflineAutoPause: options.enableOfflineAutoPause ?? true,
        isOffline: options.isOffline ?? (() => false),
      },
      undefined,
      makeHappyServerMock((url, _method, init) => {
        if (url.endsWith('/chunk')) {
          const offset = Number(new Headers(init?.headers).get('x-fm-chunk-offset') || '0');
          uploadedOffsets.push(offset);
          chunkCalls += 1;
          if (chunkCalls === 1) {
            ctrl.pause('manual');
            setTimeout(() => ctrl.resume(), 15);
          }
          return jsonResponse({ ok: true });
        }
        if (url.endsWith('/status')) {
          statusCalls += 1;
          return statusHandler(statusCalls);
        }
        return null;
      }),
    );
    return { result, uploadedOffsets, statusCalls };
  };

  // 1. receivedRanges reconciliation (covers validRanges.filter and validRanges.some)
  {
    const { uploadedOffsets } = await runStatusScenario(() =>
      jsonResponse({
        receivedRanges: [
          { offset: 0, length: 20 }, // covers chunks 0..10 and 10..20
          { offset: 20, length: 0 }, // filtered out (length <= 0)
        ],
      }),
    );
    // Chunk 0 uploaded before pause; chunk 10 skipped via receivedRanges; chunk 20 uploaded after resume
    assert.deepEqual(uploadedOffsets, [0, 20]);
  }

  // 2. bytesReceived fallback reconciliation
  {
    const { uploadedOffsets } = await runStatusScenario(() => jsonResponse({ bytesReceived: 20 }));
    assert.deepEqual(uploadedOffsets, [0, 20]);
  }

  // 3. Offline catch & transient 503 while offline -> still_offline, then succeeds when back online
  {
    let offline = true;
    const ctrl = createUploadController();
    let chunkCalls = 0;
    let statusCalls = 0;

    const result = await decodeFmSaveViaServer(
      makePayloadBlob(20),
      {
        chunkSizeBytes: 10,
        uploadConcurrency: 1,
        uploadControl: ctrl,
        enableOfflineAutoPause: true,
        isOffline: () => offline,
      },
      undefined,
      makeHappyServerMock((url) => {
        if (url.endsWith('/chunk')) {
          chunkCalls += 1;
          if (chunkCalls === 1) {
            ctrl.pause('manual');
            setTimeout(() => ctrl.resume(), 15);
          }
          return jsonResponse({ ok: true });
        }
        if (url.endsWith('/status')) {
          statusCalls += 1;
          if (statusCalls === 1) {
            setTimeout(() => ctrl.resume(), 15);
            return Promise.reject(new TypeError('Failed to fetch'));
          }
          if (statusCalls === 2) {
            setTimeout(() => {
              offline = false;
              ctrl.resume();
            }, 15);
            return jsonResponse({ error: 'gateway busy' }, 503);
          }
          return jsonResponse({ receivedOffsets: [0] });
        }
        return null;
      }),
    );
    assert.equal(result.meta.clubName, 'KVV Zelzate');
    assert.equal(statusCalls, 3);
  }

  // 4. Transient 503 while online -> ServerDecodeUnavailableError
  await assert.rejects(
    () => runStatusScenario(() => jsonResponse({ error: 'unavailable' }, 503)),
    ServerDecodeUnavailableError,
  );

  // 5. Non-OK 400 with non-JSON body -> Error with fallback message
  await assert.rejects(
    () => runStatusScenario(() => new Response('Bad Request', { status: 400 })),
    /Failed to check resumable upload status \(HTTP 400\)/,
  );
});

test('R589: chunk upload covers mid-chunk 404, retry exhaustion, non-retryable 400, timeout, and parallel pool abort', async (t) => {
  // 1. Mid-chunk 404 -> immediate ServerDecodeUnavailableError(404)
  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        makePayloadBlob(10),
        { chunkSizeBytes: 10, uploadConcurrency: 1, enableOfflineAutoPause: false },
        undefined,
        makeHappyServerMock((url) => (url.endsWith('/chunk') ? jsonResponse({}, 404) : null)),
      ),
    (err: unknown) => err instanceof ServerDecodeUnavailableError && err.statusCode === 404,
  );

  // 2. Transient 503 retry exhaustion -> ServerDecodeUnavailableError(503)
  let attempts503 = 0;
  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        makePayloadBlob(10),
        {
          chunkSizeBytes: 10,
          uploadConcurrency: 1,
          retryBaseDelayMs: 10,
          enableOfflineAutoPause: false,
        },
        undefined,
        makeHappyServerMock((url) => {
          if (url.endsWith('/chunk')) {
            attempts503 += 1;
            return jsonResponse({ error: 'busy' }, 503);
          }
          return null;
        }),
      ),
    (err: unknown) => err instanceof ServerDecodeUnavailableError && err.statusCode === 503,
  );
  assert.ok(attempts503 >= 2);

  // 3. Non-retryable 400 chunk error -> Error with JSON error message
  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        makePayloadBlob(10),
        { chunkSizeBytes: 10, uploadConcurrency: 1, enableOfflineAutoPause: false },
        undefined,
        makeHappyServerMock((url) =>
          url.endsWith('/chunk') ? jsonResponse({ error: 'Chunk hash mismatch' }, 400) : null,
        ),
      ),
    /Chunk hash mismatch/,
  );

  // 4. Chunk upload timeout via mock timers -> retries and succeeds
  {
    let chunkAttempts = 0;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      let onChunkEntered!: () => void;
      const chunkEntered = new Promise<void>((r) => {
        onChunkEntered = r;
      });
      const promise = decodeFmSaveViaServer(
        makePayloadBlob(10),
        {
          chunkSizeBytes: 10,
          uploadConcurrency: 1,
          retryBaseDelayMs: 10,
          enableOfflineAutoPause: false,
        },
        undefined,
        makeHappyServerMock((url, _method, init) => {
          if (url.endsWith('/chunk')) {
            chunkAttempts += 1;
            if (chunkAttempts === 1) {
              onChunkEntered();
              return makeAbortAwarePendingFetch(init?.signal);
            }
            return jsonResponse({ ok: true });
          }
          return null;
        }),
      );

      await chunkEntered;
      t.mock.timers.tick(40_000); // trigger SERVER_CHUNK_UPLOAD_TIMEOUT_MS
      // Let catch + sleepWithAbort register its backoff timer
      for (let i = 0; i < 6; i++) await Promise.resolve();
      t.mock.timers.tick(50); // flush retry backoff sleep

      const result = await promise;
      assert.equal(result.meta.clubName, 'KVV Zelzate');
      assert.equal(chunkAttempts, 2);
    } finally {
      t.mock.timers.reset();
    }
  }

  // 5. Parallel pool caller abort -> aborts poolController and rejects with CANCELLED_BY_USER
  {
    const abortCtrl = new AbortController();
    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          makePayloadBlob(40),
          { chunkSizeBytes: 10, uploadConcurrency: 2, enableOfflineAutoPause: false },
          undefined,
          makeHappyServerMock((url, _method, init) => {
            if (url.endsWith('/chunk')) {
              queueMicrotask(() => abortCtrl.abort());
              return makeAbortAwarePendingFetch(init?.signal);
            }
            return null;
          }),
          abortCtrl.signal,
        ),
      /CANCELLED_BY_USER/,
    );
  }
});

test('R589: finish validation and poll loop cover caller abort, pause/fallback abort, 5xx retry exhaustion, 404, 507, and non-OK errors', async () => {
  // 1. Finish missing jobId
  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        makePayloadBlob(10),
        { chunkSizeBytes: 10, uploadConcurrency: 1, enableOfflineAutoPause: false },
        undefined,
        makeHappyServerMock((url) => (url.endsWith('/finish') ? jsonResponse({}) : null)),
      ),
    /did not return a decode jobId/i,
  );

  // 2. Finish non-OK 400
  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        makePayloadBlob(10),
        { chunkSizeBytes: 10, uploadConcurrency: 1, enableOfflineAutoPause: false },
        undefined,
        makeHappyServerMock((url) =>
          url.endsWith('/finish') ? jsonResponse({ error: 'Invalid upload' }, 400) : null,
        ),
      ),
    /Invalid upload/,
  );

  // 3. Poll caller abort (covers onCallerAbortPoll)
  {
    const abortCtrl = new AbortController();
    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          makePayloadBlob(10),
          {
            chunkSizeBytes: 10,
            uploadConcurrency: 1,
            pollIntervalMs: 10,
            enableOfflineAutoPause: false,
          },
          undefined,
          makeHappyServerMock((url, _method, init) => {
            if (url.includes('/job/')) {
              queueMicrotask(() => abortCtrl.abort());
              return makeAbortAwarePendingFetch(init?.signal);
            }
            return null;
          }),
          abortCtrl.signal,
        ),
      /CANCELLED_BY_USER/,
    );
  }

  // 4. Poll pause/fallback abort (covers onPauseAbortPoll)
  {
    const ctrl = createUploadController();
    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          makePayloadBlob(10),
          {
            chunkSizeBytes: 10,
            uploadConcurrency: 1,
            uploadControl: ctrl,
            pollIntervalMs: 10,
            enableOfflineAutoPause: false,
          },
          undefined,
          makeHappyServerMock((url, _method, init) => {
            if (url.includes('/job/')) {
              queueMicrotask(() => ctrl.requestLocalFallback());
              return makeAbortAwarePendingFetch(init?.signal);
            }
            return null;
          }),
        ),
      ServerDecodeUnavailableError,
    );
  }

  // 5. Poll transient 503 retry loop -> exhaustion
  {
    let pollCalls = 0;
    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          makePayloadBlob(10),
          {
            chunkSizeBytes: 10,
            uploadConcurrency: 1,
            pollIntervalMs: 10,
            retryBaseDelayMs: 10,
            enableOfflineAutoPause: false,
          },
          undefined,
          makeHappyServerMock((url) => {
            if (url.includes('/job/')) {
              pollCalls += 1;
              return jsonResponse({ error: 'overloaded' }, 503);
            }
            return null;
          }),
        ),
      (err: unknown) => err instanceof ServerDecodeUnavailableError && err.statusCode === 503,
    );
    assert.ok(pollCalls >= 2);
  }

  // 6. Poll 404 mid-decode -> ServerDecodeUnavailableError(404)
  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        makePayloadBlob(10),
        { chunkSizeBytes: 10, uploadConcurrency: 1, enableOfflineAutoPause: false },
        undefined,
        makeHappyServerMock((url) => (url.includes('/job/') ? jsonResponse({}, 404) : null)),
      ),
    (err: unknown) => err instanceof ServerDecodeUnavailableError && err.statusCode === 404,
  );

  // 7. Poll 507 OOM -> ServerDecodeUnavailableError(507)
  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        makePayloadBlob(10),
        { chunkSizeBytes: 10, uploadConcurrency: 1, enableOfflineAutoPause: false },
        undefined,
        makeHappyServerMock((url) =>
          url.includes('/job/') ? jsonResponse({ error: 'OOM killed' }, 507) : null,
        ),
      ),
    (err: unknown) => err instanceof ServerDecodeUnavailableError && err.statusCode === 507,
  );

  // 8. Poll non-OK 400 -> Error
  await assert.rejects(
    () =>
      decodeFmSaveViaServer(
        makePayloadBlob(10),
        { chunkSizeBytes: 10, uploadConcurrency: 1, enableOfflineAutoPause: false },
        undefined,
        makeHappyServerMock((url) =>
          url.includes('/job/') ? jsonResponse({ error: 'Bad job id' }, 400) : null,
        ),
      ),
    /Bad job id/,
  );

  // 9. Poll network error retry loop -> exhaustion
  {
    let pollNetCalls = 0;
    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          makePayloadBlob(10),
          {
            chunkSizeBytes: 10,
            uploadConcurrency: 1,
            pollIntervalMs: 10,
            retryBaseDelayMs: 10,
            enableOfflineAutoPause: false,
          },
          undefined,
          makeHappyServerMock((url) => {
            if (url.includes('/job/')) {
              pollNetCalls += 1;
              return Promise.reject(new TypeError('socket hang up'));
            }
            return null;
          }),
        ),
      ServerDecodeUnavailableError,
    );
    assert.ok(pollNetCalls >= 2);
  }

  // 10. Poll maxPollDurationMs expiry -> ServerDecodeUnavailableError(504)
  {
    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          makePayloadBlob(10),
          {
            chunkSizeBytes: 10,
            uploadConcurrency: 1,
            pollIntervalMs: 15,
            maxPollDurationMs: 25,
            enableOfflineAutoPause: false,
          },
          undefined,
          makeHappyServerMock((url) =>
            url.includes('/job/')
              ? jsonResponse({ status: 'running', progress: 'Scanning…' })
              : null,
          ),
        ),
      (err: unknown) => err instanceof ServerDecodeUnavailableError && err.statusCode === 504,
    );
  }

  // 11. Scope variants, layoutBase, benchmarkId telemetry, and parallel worker error aborting siblings
  {
    const result = await decodeFmSaveViaServer(
      makePayloadBlob(10),
      {
        chunkSizeBytes: 10,
        uploadConcurrency: 1,
        scope: 'full_league',
        layoutBase: '27.1',
        benchmarkId: 'r589-bench',
        enableOfflineAutoPause: false,
      },
      undefined,
      makeHappyServerMock((url) =>
        url.includes('/job/')
          ? jsonResponse({
              status: 'done',
              payload: makeDecodedStub(),
              serverStageTimingsMs: { unpackMs: 12 },
            })
          : null,
      ),
    );
    assert.equal(result.meta.clubName, 'KVV Zelzate');

    await assert.rejects(
      () =>
        decodeFmSaveViaServer(
          makePayloadBlob(40),
          {
            chunkSizeBytes: 10,
            uploadConcurrency: 2,
            scope: 'full_save',
            enableOfflineAutoPause: false,
          },
          undefined,
          makeHappyServerMock((url, _method, init) => {
            if (url.endsWith('/chunk')) {
              const offset = Number(new Headers(init?.headers).get('x-fm-chunk-offset') || '0');
              if (offset === 0) {
                return jsonResponse({ error: 'corrupt chunk' }, 400);
              }
              return makeAbortAwarePendingFetch(init?.signal);
            }
            return null;
          }),
        ),
      /corrupt chunk/,
    );
  }
});
