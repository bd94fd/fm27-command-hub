import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyCheckpointRecoveryWarning,
  buildCheckpointRecoveryWarning,
  cancelFmSaveDecode,
  checkServerDecodeStatus,
  decodeFmSaveFile,
  decodeFmSaveInBrowserWorker,
  decodeFmSaveViaServer,
  formatWorkerTimeoutMessage,
  isValidSquadCheckpoint,
  SERVER_MAX_SAVE_BYTES,
  type FmSaveProgressStage,
} from './fmSaveReader.ts';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator.ts';
import { getSaveLoadBenchmarks, startSaveLoadBenchmark } from '../utils/saveLoadBenchmark.ts';
import { installFakeTimers } from '../testUtils/clientRecoveryTestHelpers.ts';

function makeDecodedPayload(clubName = 'KVV Zelzate', playerCount = 1): DecodedFmSavePayload {
  return {
    meta: {
      game: 'FM27',
      build: '27.2.0',
      knownBuild: true,
      saveName: 'test.fm',
      gameDateIso: '2027-03-14',
      gameDateDmy: '14/03/2027',
      clubUid: 4165,
      clubName,
      managerName: 'Bobby Dean',
      balance: 250_000,
      fmsaveVersion: '0.18.6',
      fastSync: false,
    },
    players: Array.from({ length: playerCount }, (_, idx) => ({
      uid: idx + 1,
      name: `Player ${idx + 1}`,
      position: 'MC',
      age: 22,
    })),
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    extractionWarnings: [],
    warnings: [],
  } as unknown as DecodedFmSavePayload;
}

class FakeWorker {
  public readonly posted: Array<Record<string, unknown>> = [];
  public terminatedCount = 0;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  postMessage(msg: Record<string, unknown>): void {
    this.posted.push(msg);
  }

  terminate(): void {
    this.terminatedCount += 1;
  }

  emit(type: 'message' | 'error' | 'messageerror', event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeDocumentTarget {
  public visibilityState: DocumentVisibilityState;
  private readonly listeners = new Set<EventListenerOrEventListenerObject>();

  constructor(initial: DocumentVisibilityState = 'visible') {
    this.visibilityState = initial;
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (type === 'visibilitychange' && listener) {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (type === 'visibilitychange' && listener) {
      this.listeners.delete(listener);
    }
  }

  setVisibility(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    const event = new Event('visibilitychange');
    for (const listener of [...this.listeners]) {
      if (typeof listener === 'function') {
        listener(event);
      } else {
        listener.handleEvent(event);
      }
    }
  }

  listenerCount(): number {
    return this.listeners.size;
  }
}

test('R310: checkpoint validation, warning formatting, and timeout message helpers cover all stage labels', () => {
  assert.equal(isValidSquadCheckpoint(null), false);
  assert.equal(isValidSquadCheckpoint({ players: [] }), false);
  assert.equal(isValidSquadCheckpoint(makeDecodedPayload('Club', 2)), true);

  const stages = [
    ['stage_1_squad', 'Stage 1 (Club & Squad)'],
    ['stage_2_club_core', 'Stage 2 (Finances, Staff, Tactics & Mentoring)'],
    ['stage_3_club_ops', 'Stage 3 (Club Ops, Last-5 Form, Contracts & Market Scan)'],
    ['stage_3_fixtures_league', 'Stage 4 (Fixtures & Full Domestic League Table)'],
    ['stage_4_fixtures_league', 'Stage 4 (Fixtures & Full Domestic League Table)'],
    ['stage_4_club_ops', 'Stage 4 (Club Ops, Market Scan & Match xG)'],
    ['stage_4_player_stats', 'Stage 4 (Match xG, Player Season Stats & Last-5 Form)'],
    ['custom_stage', 'custom_stage'],
    ['', 'Squad Checkpoint'],
  ] as const;

  for (const [stage, expectedLabel] of stages) {
    const msg = buildCheckpointRecoveryWarning('error', 'Stage X', 12.34, stage);
    assert.ok(msg.includes(expectedLabel), `Expected "${expectedLabel}" in "${msg}"`);
  }

  assert.match(
    buildCheckpointRecoveryWarning('inactivity', 'Reading fixtures', 90, 'stage_1_squad'),
    /stalled for 150s/,
  );
  assert.match(
    buildCheckpointRecoveryWarning('inactivity', 'Reading fixtures', 90, 'stage_1_squad', 30),
    /stalled for 30s/,
  );
  assert.match(
    buildCheckpointRecoveryWarning('ceiling', 'Reading stats', 480, 'stage_2_club_core'),
    /480s hard ceiling/,
  );
  assert.match(
    buildCheckpointRecoveryWarning('ceiling', 'Reading stats', 120, 'stage_2_club_core', 60),
    /60s hard ceiling/,
  );

  assert.match(formatWorkerTimeoutMessage('inactivity', 'Stage 2', 30, 15), /stalled for 15s/);
  assert.match(formatWorkerTimeoutMessage('ceiling', 'Stage 4', 120, 60), /exceeded the 60s/);

  const basePayload = makeDecodedPayload('Dedup Club', 1);
  const once = applyCheckpointRecoveryWarning(basePayload, 'Recovery note', 1234.6);
  const twice = applyCheckpointRecoveryWarning(once, 'Recovery note');
  assert.deepEqual(once.extractionWarnings, ['Recovery note']);
  assert.deepEqual(once.warnings, ['Recovery note']);
  assert.equal(once.stepTimingsMs?.totalDecodeMs, 1235);
  assert.deepEqual(twice.extractionWarnings, ['Recovery note']);
  assert.deepEqual(twice.warnings, ['Recovery note']);
});

test('R310: decodeFmSaveInBrowserWorker resolves result, filters stale requestIds, forwards stage progress, and marks benchmark stages', async () => {
  const worker = new FakeWorker();
  const doc = new FakeDocumentTarget('visible');
  let clock = 1_000;
  const stages: FmSaveProgressStage[] = [];
  const file = new File([new Uint8Array(16)], 'career.fm');
  const benchmarkId = startSaveLoadBenchmark({
    fileName: 'career.fm',
    fileSizeBytes: 16,
    mode: 'full',
  });

  const promise = decodeFmSaveInBrowserWorker(file, (stage) => stages.push(stage), {
    clubHint: 'KVV Zelzate',
    scope: 'club_and_division',
    fastSync: false,
    layoutBase: '27.2',
    benchmarkId,
    workerFactory: () => worker as unknown as Worker,
    documentTarget: doc as unknown as Document,
    now: () => clock,
    inactivityTimeoutMs: 5_000,
    hardCeilingMs: 10_000,
  });

  assert.equal(worker.posted.length, 1);
  const parseMsg = worker.posted[0];
  assert.equal(parseMsg.type, 'parse_fm');
  assert.equal(parseMsg.file, file);
  const requestId = parseMsg.requestId as number;

  // Stale requestId and null messages must be ignored completely
  worker.emit('message', { data: null });
  worker.emit('message', {
    data: { type: 'result', requestId: requestId - 1, data: makeDecodedPayload('Stale Club') },
  });
  worker.emit('message', {
    data: { type: 'error', requestId: requestId + 999, message: 'Stale error' },
  });

  // Progress stage with computed elapsedSec and explicit metadata
  clock = 2_500;
  worker.emit('message', {
    data: {
      type: 'stage',
      requestId,
      stage: 'parse',
      stageCode: 'reading_players',
      step: 'Stage 1',
      phase: 'squad',
      progressPct: 35,
      label: 'Reading squad…',
      technicalDetail: 'step_players',
    },
  });
  assert.equal(stages.length, 1);
  assert.equal(stages[0].elapsedSec, 1.5);
  assert.equal(stages[0].stageCode, 'reading_players');
  assert.equal(stages[0].progressPct, 35);
  assert.equal(stages[0].technicalDetail, 'step_players');

  // Resolve via payload field (alternate to data)
  const expected = makeDecodedPayload('Resolved Club', 2);
  worker.emit('message', {
    data: { type: 'result', requestId, payload: expected },
  });

  const decoded = await promise;
  assert.equal(decoded, expected);
  assert.equal(worker.terminatedCount, 1);
  assert.equal(worker.listenerCount('message'), 0);
  assert.equal(worker.listenerCount('error'), 0);
  assert.equal(worker.listenerCount('messageerror'), 0);
  assert.equal(doc.listenerCount(), 0);
  const bench = getSaveLoadBenchmarks().find((b) => b.id === benchmarkId);
  assert.equal(bench?.id, benchmarkId);
  assert.notEqual(bench?.marksMs.transfer_start, undefined);
  assert.notEqual(bench?.marksMs.transfer_complete, undefined);
});

test('R310: explicit worker error, worker.onerror, and worker.onmessageerror reject cleanly without checkpoint and recover when checkpoint exists', async () => {
  const originalWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };

  try {
    // 1. Explicit error payload with technicalDetail and NO checkpoint -> rejects
    const w1 = new FakeWorker();
    const p1 = decodeFmSaveInBrowserWorker(new File(['x'], 'a.fm'), undefined, {
      workerFactory: () => w1 as unknown as Worker,
      documentTarget: null,
      inactivityTimeoutMs: 5_000,
      hardCeilingMs: 10_000,
    });
    const req1 = w1.posted[0].requestId as number;
    w1.emit('message', {
      data: {
        type: 'error',
        requestId: req1,
        message: 'Corrupt save header',
        technicalDetail: 'ZstdError: invalid frame',
      },
    });
    await assert.rejects(() => p1, /Corrupt save header/);
    assert.equal(w1.terminatedCount, 1);
    assert.ok(warnings.some((w) => w.includes('ZstdError: invalid frame')));

    // 2. worker.onerror without message and NO checkpoint -> rejects with default mobile-memory message
    const w2 = new FakeWorker();
    const p2 = decodeFmSaveInBrowserWorker(new File(['x'], 'b.fm'), undefined, {
      workerFactory: () => w2 as unknown as Worker,
      documentTarget: null,
      inactivityTimeoutMs: 5_000,
      hardCeilingMs: 10_000,
    });
    w2.emit('error', { message: '' });
    await assert.rejects(() => p2, /worker stopped unexpectedly/i);
    assert.equal(w2.terminatedCount, 1);

    // 3. worker.onmessageerror with NO checkpoint -> rejects with transfer error
    const w3 = new FakeWorker();
    const p3 = decodeFmSaveInBrowserWorker(new File(['x'], 'c.fm'), undefined, {
      workerFactory: () => w3 as unknown as Worker,
      documentTarget: null,
      inactivityTimeoutMs: 5_000,
      hardCeilingMs: 10_000,
    });
    w3.emit('messageerror', {});
    await assert.rejects(() => p3, /Could not transfer decoded data/i);
    assert.equal(w3.terminatedCount, 1);

    // 4. Valid checkpoint (plus throwing onCheckpoint listener & invalid checkpoint ignored) -> recovers on worker.onerror
    const w4 = new FakeWorker();
    let checkpointCalls = 0;
    const p4 = decodeFmSaveInBrowserWorker(new File(['x'], 'd.fm'), undefined, {
      workerFactory: () => w4 as unknown as Worker,
      documentTarget: null,
      inactivityTimeoutMs: 5_000,
      hardCeilingMs: 10_000,
      onCheckpoint: () => {
        checkpointCalls += 1;
        throw new Error('UI checkpoint listener boom');
      },
    });
    const req4 = w4.posted[0].requestId as number;
    // Invalid empty checkpoint must be ignored
    w4.emit('message', {
      data: {
        type: 'checkpoint',
        requestId: req4,
        stage: 'stage_1_squad',
        payload: { players: [] },
      },
    });
    // Valid squad checkpoint stored despite throwing UI listener
    w4.emit('message', {
      data: {
        type: 'checkpoint',
        requestId: req4,
        stage: 'stage_2_club_core',
        payload: makeDecodedPayload('Recovered Club', 3),
      },
    });
    w4.emit('error', { message: 'Worker OOM' });

    const recovered = await p4;
    assert.equal(checkpointCalls, 1);
    assert.equal(recovered.meta.clubName, 'Recovered Club');
    assert.equal(recovered.players.length, 3);
    assert.ok(
      recovered.extractionWarnings?.some((w) => w.includes('Checkpoint recovery (Stage 2')),
      'Expected Stage 2 checkpoint recovery warning',
    );
    assert.equal(w4.terminatedCount, 1);
  } finally {
    console.warn = originalWarn;
  }
});

test('R310: cancelFmSaveDecode aborts active browser worker job and terminates worker cleanly', async () => {
  const originalWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };

  try {
    const worker = new FakeWorker();
    const doc = new FakeDocumentTarget('visible');
    const promise = decodeFmSaveInBrowserWorker(new File(['x'], 'cancel.fm'), undefined, {
      workerFactory: () => worker as unknown as Worker,
      documentTarget: doc as unknown as Document,
      inactivityTimeoutMs: 5_000,
      hardCeilingMs: 10_000,
    });

    cancelFmSaveDecode('Superseded by test');
    await assert.rejects(() => promise, /CANCELLED_BY_USER/);
    assert.equal(worker.terminatedCount, 1);
    assert.equal(doc.listenerCount(), 0);
    assert.ok(warnings.some((w) => w.includes('Superseded by test')));

    // Idle cancel with default reason must not throw or warn
    const warnCountBefore = warnings.length;
    cancelFmSaveDecode();
    assert.equal(warnings.length, warnCountBefore);
  } finally {
    console.warn = originalWarn;
  }
});

test('R310: visibility suspension pauses watchdogs while hidden, extends hard ceiling on return, and detaches listeners on completion', async () => {
  const worker = new FakeWorker();
  const doc = new FakeDocumentTarget('visible');
  let clock = 10_000;

  const promise = decodeFmSaveInBrowserWorker(new File(['x'], 'vis.fm'), undefined, {
    workerFactory: () => worker as unknown as Worker,
    documentTarget: doc as unknown as Document,
    now: () => clock,
    inactivityTimeoutMs: 35,
    hardCeilingMs: 60,
  });
  const requestId = worker.posted[0].requestId as number;

  // Hide the tab immediately so both timers are paused
  doc.setVisibility('hidden');
  // Duplicate hidden event is a no-op
  doc.setVisibility('hidden');
  // Stage messages while hidden must not re-arm the inactivity timer
  worker.emit('message', {
    data: { type: 'stage', requestId, stage: 'parse', label: 'Paused in background' },
  });

  // Wait longer than both inactivityTimeoutMs (35ms) and hardCeilingMs (60ms)
  await new Promise((resolve) => setTimeout(resolve, 90));
  clock += 90;

  // Return to visible: hard ceiling is extended by hiddenMs (90ms), so job is still alive
  doc.setVisibility('visible');
  // Duplicate visible event when already visible is a no-op
  doc.setVisibility('visible');
  assert.equal(worker.terminatedCount, 0);

  // Now resolve cleanly and confirm visibilitychange listener is detached
  const payload = makeDecodedPayload('Visible Again Club', 1);
  worker.emit('message', { data: { type: 'result', requestId, data: payload } });

  const decoded = await promise;
  assert.equal(decoded.meta.clubName, 'Visible Again Club');
  assert.equal(doc.listenerCount(), 0);
});

test('R310: starting decode while tab is already hidden suspends watchdogs until visible, and inactivity/ceiling timeouts trigger recovery or rejection', async () => {
  // 1. Starting already hidden waits until visible without firing inactivity prematurely
  const hiddenDoc = new FakeDocumentTarget('hidden');
  const wHidden = new FakeWorker();
  const pHidden = decodeFmSaveInBrowserWorker(new File(['x'], 'hidden.fm'), undefined, {
    workerFactory: () => wHidden as unknown as Worker,
    documentTarget: hiddenDoc as unknown as Document,
    inactivityTimeoutMs: 25,
    hardCeilingMs: 50,
  });
  const reqHidden = wHidden.posted[0].requestId as number;
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(wHidden.terminatedCount, 0);
  wHidden.emit('message', {
    data: { type: 'result', requestId: reqHidden, data: makeDecodedPayload('Hidden Start Club') },
  });
  const resHidden = await pHidden;
  assert.equal(resHidden.meta.clubName, 'Hidden Start Club');
  assert.equal(hiddenDoc.listenerCount(), 0);

  // 2. Inactivity timeout without checkpoint rejects with stall message
  const wInact = new FakeWorker();
  await assert.rejects(
    () =>
      decodeFmSaveInBrowserWorker(new File(['x'], 'stall.fm'), undefined, {
        workerFactory: () => wInact as unknown as Worker,
        documentTarget: null,
        inactivityTimeoutMs: 20,
        hardCeilingMs: 5_000,
      }),
    /stalled for/i,
  );
  assert.equal(wInact.terminatedCount, 1);

  // 3. Hard ceiling timeout with valid checkpoint recovers with ceiling warning
  const wCeil = new FakeWorker();
  const pCeil = decodeFmSaveInBrowserWorker(new File(['x'], 'ceil.fm'), undefined, {
    workerFactory: () => wCeil as unknown as Worker,
    documentTarget: null,
    inactivityTimeoutMs: 5_000,
    hardCeilingMs: 25,
  });
  const reqCeil = wCeil.posted[0].requestId as number;
  wCeil.emit('message', {
    data: {
      type: 'checkpoint',
      requestId: reqCeil,
      stage: 'stage_1_squad',
      payload: makeDecodedPayload('Ceiling Recovered Club', 2),
    },
  });
  const ceilRecovered = await pCeil;
  assert.equal(ceilRecovered.meta.clubName, 'Ceiling Recovered Club');
  assert.ok(ceilRecovered.extractionWarnings?.some((w) => /hard ceiling/i.test(w)));
  assert.equal(wCeil.terminatedCount, 1);
});

test('R310: checkServerDecodeStatus honors AbortSignal, decodeFmSaveViaServer rejects >1 GB saves, and decodeFmSaveFile supersedes active jobs', async () => {
  // 1. Pre-aborted signal throws CANCELLED_BY_USER immediately
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    () => checkServerDecodeStatus(async () => new Response('{}'), preAborted.signal),
    /CANCELLED_BY_USER/,
  );

  // 1b. Non-ok response, network error, and healthy 200 response
  const nonOk = await checkServerDecodeStatus(async () => new Response('', { status: 503 }));
  assert.deepEqual(nonOk, { serverDecodeAvailable: false });

  const netErr = await checkServerDecodeStatus(async () => {
    throw new TypeError('Failed to fetch');
  });
  assert.deepEqual(netErr, { serverDecodeAvailable: false });

  const okStatus = await checkServerDecodeStatus(
    async () =>
      new Response(
        JSON.stringify({
          serverDecodeAvailable: true,
          pythonVersion: '3.12.1',
          fmsaveVersion: '0.18.6',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  );
  assert.deepEqual(okStatus, {
    serverDecodeAvailable: true,
    pythonVersion: '3.12.1',
    fmsaveVersion: '0.18.6',
  });

  // 1c. decodeFmSaveWithServerFirst handles pre-aborted signal and viewportWidth Fast Sync default
  const { decodeFmSaveWithServerFirst } = await import('./fmSaveReader.ts');
  const abortedSig = new AbortController();
  abortedSig.abort();
  await assert.rejects(
    () =>
      decodeFmSaveWithServerFirst(
        new File(['x'], 'aborted.fm'),
        undefined,
        { forceBrowserWorker: true },
        { signal: abortedSig.signal },
      ),
    /CANCELLED_BY_USER/,
  );

  const validFmHeader = new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00]);
  let receivedFallbackFastSync: boolean | undefined;
  const fallbackRes = await decodeFmSaveWithServerFirst(
    new File([validFmHeader], 'narrow.fm'),
    undefined,
    { forceBrowserWorker: true, viewportWidth: 390 },
    {
      browserFallback: async (_f, _cb, opts) => {
        receivedFallbackFastSync = opts.fastSync;
        return makeDecodedPayload('Narrow Fallback Club');
      },
    },
  );
  assert.equal(fallbackRes.meta.clubName, 'Narrow Fallback Club');
  assert.equal(typeof receivedFallbackFastSync, 'boolean');

  // 1d. Throwing onCheckpoint is swallowed, msg.payload resolves, and default error messages work
  const wCp = new FakeWorker();
  const pCp = decodeFmSaveInBrowserWorker(new File(['x'], 'cp-throw.fm'), undefined, {
    workerFactory: () => wCp as unknown as Worker,
    documentTarget: null,
    onCheckpoint: () => {
      throw new Error('UI listener failed');
    },
  });
  const reqCp = wCp.posted[0].requestId as number;
  wCp.emit('message', {
    data: { type: 'checkpoint', requestId: reqCp, data: makeDecodedPayload('Data CP Club', 1) },
  });
  wCp.emit('message', {
    data: {
      type: 'result',
      requestId: reqCp,
      payload: makeDecodedPayload('Payload Final Club', 1),
    },
  });
  const cpResult = await pCp;
  assert.equal(cpResult.meta.clubName, 'Payload Final Club');

  const wEmptyErr = new FakeWorker();
  const pEmptyErr = decodeFmSaveInBrowserWorker(new File(['x'], 'empty-err.fm'), undefined, {
    workerFactory: () => wEmptyErr as unknown as Worker,
    documentTarget: null,
  });
  wEmptyErr.emit('message', { data: { type: 'error', requestId: wEmptyErr.posted[0].requestId } });
  await assert.rejects(() => pEmptyErr, /Failed to decode \.fm save file/);

  const wEmptyOnErr = new FakeWorker();
  const pEmptyOnErr = decodeFmSaveInBrowserWorker(new File(['x'], 'empty-onerr.fm'), undefined, {
    workerFactory: () => wEmptyOnErr as unknown as Worker,
    documentTarget: null,
  });
  wEmptyOnErr.emit('error', { message: '' });
  await assert.rejects(() => pEmptyOnErr, /stopped unexpectedly/i);

  // 2. Abort during in-flight fetch throws CANCELLED_BY_USER
  const midAbort = new AbortController();
  await assert.rejects(
    () =>
      checkServerDecodeStatus(async () => {
        midAbort.abort();
        throw new Error('aborted');
      }, midAbort.signal),
    /CANCELLED_BY_USER/,
  );

  // 3. Oversized (> 1 GB) save rejected before any network calls
  const hugeBlob = new Blob([new Uint8Array(8)]);
  Object.defineProperty(hugeBlob, 'size', { value: SERVER_MAX_SAVE_BYTES + 1 });
  await assert.rejects(
    () =>
      decodeFmSaveViaServer(hugeBlob, {
        fileName: 'huge.fm',
        scope: 'full_database',
        enableOfflineAutoPause: false,
      }),
    /exceeds the 1024 MB/,
  );

  // 4. decodeFmSaveFile supersedes an in-flight decode and accepts string clubHint
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    let releaseFirst!: () => void;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        throw new Error('aborted');
      }
      return await new Promise<Response>((_resolve, reject) => {
        releaseFirst = () => reject(new Error('first released'));
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    }) as typeof fetch;

    const firstJob = decodeFmSaveFile(
      new File([validFmHeader, 'a'], 'first.fm'),
      undefined,
      'Wrexham',
    );
    // Second call supersedes firstJob (triggers cancelFmSaveDecode concurrency guard)
    const secondJob = decodeFmSaveFile(new File([validFmHeader, 'b'], 'second.fm'), undefined, {
      forceBrowserWorker: true,
    });
    // Cancel second job immediately so it doesn't try to boot real Worker
    cancelFmSaveDecode();
    releaseFirst?.();
    await assert.rejects(() => firstJob);
    await assert.rejects(() => secondJob);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

test('R411: checkServerDecodeStatus handles pre-aborted signal, mid-flight abort, 8s timeout cleanup, and non-OK responses', async () => {
  const fakeTimers = installFakeTimers();
  try {
    // 1. Pre-aborted caller signal rejects immediately without invoking fetch or scheduling timeout
    const preAborted = new AbortController();
    preAborted.abort();
    let preAbortedFetchCalled = false;
    await assert.rejects(
      () =>
        checkServerDecodeStatus(async () => {
          preAbortedFetchCalled = true;
          return new Response('{}', { status: 200 });
        }, preAborted.signal),
      /CANCELLED_BY_USER/,
    );
    assert.equal(preAbortedFetchCalled, false);
    assert.equal(fakeTimers.timers.length, 0);

    // 2. Mid-flight caller abort propagates to internal signal, throws CANCELLED_BY_USER, clears 8s timer, and removes listener
    const caller = new AbortController();
    let removedListeners = 0;
    const trackedSignal = {
      get aborted() {
        return caller.signal.aborted;
      },
      addEventListener: caller.signal.addEventListener.bind(caller.signal),
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === 'abort') removedListeners += 1;
        if (listener) caller.signal.removeEventListener(type, listener);
      },
    } as unknown as AbortSignal;

    let observedInternalAbort = false;
    await assert.rejects(
      () =>
        checkServerDecodeStatus(async (_url, init) => {
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => {
                observedInternalAbort = true;
                reject(new DOMException('Aborted', 'AbortError'));
              },
              { once: true },
            );
            queueMicrotask(() => caller.abort());
          });
        }, trackedSignal),
      /CANCELLED_BY_USER/,
    );
    assert.equal(observedInternalAbort, true);
    assert.equal(fakeTimers.activeCount(), 0, 'mid-flight abort must clear 8s timeout');
    assert.equal(removedListeners, 1, 'mid-flight abort must remove caller abort listener');

    // 3. 8-second timeout aborts internal controller, returns unavailable, and cleans up timer + caller listener
    const slowCaller = new AbortController();
    let slowRemoved = 0;
    const slowSignal = {
      get aborted() {
        return slowCaller.signal.aborted;
      },
      addEventListener: slowCaller.signal.addEventListener.bind(slowCaller.signal),
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === 'abort') slowRemoved += 1;
        if (listener) slowCaller.signal.removeEventListener(type, listener);
      },
    } as unknown as AbortSignal;

    let timeoutTriggeredAbort = false;
    const statusPromise = checkServerDecodeStatus(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              timeoutTriggeredAbort = true;
              reject(new DOMException('Timeout', 'AbortError'));
            },
            { once: true },
          );
        }),
      slowSignal,
    );
    assert.equal(fakeTimers.activeCount(), 1);
    assert.equal(fakeTimers.fireByDelay(8_000), 1, '8s timeout timer must be registered');
    const timedOutStatus = await statusPromise;
    assert.equal(timeoutTriggeredAbort, true);
    assert.deepEqual(timedOutStatus, { serverDecodeAvailable: false });
    assert.equal(fakeTimers.activeCount(), 0);
    assert.equal(slowRemoved, 1, '8s timeout must remove caller abort listener in finally');

    // 4. Non-OK response returns unavailable and clears 8s timeout
    const nonOk = await checkServerDecodeStatus(
      async () => new Response('Service Unavailable', { status: 503 }),
    );
    assert.deepEqual(nonOk, { serverDecodeAvailable: false });
    assert.equal(fakeTimers.activeCount(), 0);

    // 5. OK response with omitted optional fields normalizes nulls
    const partialOk = await checkServerDecodeStatus(
      async () =>
        new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    assert.deepEqual(partialOk, {
      serverDecodeAvailable: true,
      pythonVersion: null,
      fmsaveVersion: null,
    });
    assert.equal(fakeTimers.activeCount(), 0);
  } finally {
    fakeTimers.restore();
  }
});
