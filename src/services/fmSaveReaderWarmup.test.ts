import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cancelFmSaveDecode,
  decodeFmSaveInBrowserWorker,
  warmBrowserDecoder,
} from './fmSaveReader.ts';
import { installFakeTimers } from '../testUtils/clientRecoveryTestHelpers.ts';

test('the decoder warmup waits for the service worker to take control', () => {
  const posted: Array<{ type?: string }> = [];
  const listeners: Array<() => void> = [];

  class FakeWorker {
    postMessage(message: { type?: string }) {
      posted.push(message);
    }
  }

  const globals = globalThis as unknown as {
    Worker?: typeof Worker;
    window?: unknown;
    navigator?: unknown;
  };
  const originalWorker = globals.Worker;
  const originalWindow = globals.window;
  const originalNavigator = globals.navigator;

  globals.Worker = FakeWorker as unknown as typeof Worker;
  globals.window = { location: { origin: 'https://hub.example' } };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      serviceWorker: {
        controller: null,
        addEventListener: (type: string, listener: () => void) => {
          if (type === 'controllerchange') listeners.push(listener);
        },
      },
    },
  });

  const fakeTimers = installFakeTimers();
  try {
    warmBrowserDecoder();
    assert.equal(posted.length, 0, 'the worker must not start before the page is controlled');
    assert.equal(listeners.length, 1, 'the warmup waits for controllerchange');
    assert.equal(fakeTimers.timers.length, 1);
    assert.equal(fakeTimers.timers[0]?.delayMs, 5000);

    listeners[0]?.();
    assert.equal(posted.length, 1, 'the warmup starts once the page is controlled');
    assert.equal(posted[0]?.type, 'warmup');
    assert.equal(
      fakeTimers.timers[0]?.cleared,
      true,
      'controllerchange must clear the 5s fallback timer',
    );
    assert.equal(fakeTimers.fireAll(), 0, 'cleared fallback timer must not fire later');
  } finally {
    fakeTimers.restore();
    cancelFmSaveDecode();
    globals.Worker = originalWorker;
    globals.window = originalWindow;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  }
});

test('R411: warmBrowserDecoder fires 5s fallback timer when controllerchange never arrives and ignores duplicate calls', () => {
  const posted: Array<{ type?: string; origin?: string }> = [];
  const listeners: Array<() => void> = [];

  class FakeWorker {
    postMessage(message: { type?: string; origin?: string }) {
      posted.push(message);
    }
    terminate() {}
  }

  const globals = globalThis as unknown as {
    Worker?: typeof Worker;
    window?: unknown;
    navigator?: unknown;
  };
  const originalWorker = globals.Worker;
  const originalWindow = globals.window;
  const originalNavigator = globals.navigator;
  const fakeTimers = installFakeTimers();

  globals.Worker = FakeWorker as unknown as typeof Worker;
  globals.window = { location: { origin: 'https://phone.fm27.test' } };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      serviceWorker: {
        controller: null,
        addEventListener: (type: string, listener: () => void) => {
          if (type === 'controllerchange') listeners.push(listener);
        },
      },
    },
  });

  try {
    warmBrowserDecoder();
    warmBrowserDecoder();
    assert.equal(listeners.length, 1, 'duplicate warmup calls must be ignored');
    assert.equal(posted.length, 0);
    assert.equal(fakeTimers.activeCount(), 1);
    assert.equal(fakeTimers.timers[0]?.delayMs, 5000);

    const fired = fakeTimers.fireByDelay(5000);
    assert.equal(fired, 1);
    assert.equal(posted.length, 1);
    assert.equal(posted[0]?.type, 'warmup');
    assert.equal(posted[0]?.origin, 'https://phone.fm27.test');
    assert.equal(typeof (posted[0] as { requestId?: unknown })?.requestId, 'number');
  } finally {
    fakeTimers.restore();
    cancelFmSaveDecode();
    globals.Worker = originalWorker;
    globals.window = originalWindow;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  }
});

test('R411: warmBrowserDecoder posts immediately when service worker controller is already active', () => {
  const posted: Array<{ type?: string; origin?: string }> = [];
  let listenerRegistered = false;

  class FakeWorker {
    postMessage(message: { type?: string; origin?: string }) {
      posted.push(message);
    }
    terminate() {}
  }

  const globals = globalThis as unknown as {
    Worker?: typeof Worker;
    window?: unknown;
    navigator?: unknown;
  };
  const originalWorker = globals.Worker;
  const originalWindow = globals.window;
  const originalNavigator = globals.navigator;
  const fakeTimers = installFakeTimers();

  globals.Worker = FakeWorker as unknown as typeof Worker;
  globals.window = { location: { origin: 'https://controlled.fm27.test' } };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      serviceWorker: {
        controller: { state: 'activated' },
        addEventListener: () => {
          listenerRegistered = true;
        },
      },
    },
  });

  try {
    warmBrowserDecoder();
    assert.equal(posted.length, 1);
    assert.equal(posted[0]?.type, 'warmup');
    assert.equal(posted[0]?.origin, 'https://controlled.fm27.test');
    assert.equal(typeof (posted[0] as { requestId?: unknown })?.requestId, 'number');
    assert.equal(listenerRegistered, false);
    assert.equal(fakeTimers.timers.length, 0);
  } finally {
    fakeTimers.restore();
    cancelFmSaveDecode();
    globals.Worker = originalWorker;
    globals.window = originalWindow;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  }
});

test('R411: warmBrowserDecoder skips warmup while a decode job is active (both on entry and on fallback timer)', async () => {
  const warmupPosted: Array<{ type?: string }> = [];
  const decodeWorkerPosted: Array<Record<string, unknown>> = [];

  class FakeWarmupWorker {
    postMessage(message: { type?: string }) {
      warmupPosted.push(message);
    }
    terminate() {}
  }

  class FakeDecodeWorker {
    addEventListener() {}
    removeEventListener() {}
    postMessage(msg: Record<string, unknown>) {
      decodeWorkerPosted.push(msg);
    }
    terminate() {}
  }

  const globals = globalThis as unknown as {
    Worker?: typeof Worker;
    window?: unknown;
    navigator?: unknown;
  };
  const originalWorker = globals.Worker;
  const originalWindow = globals.window;
  const originalNavigator = globals.navigator;
  const fakeTimers = installFakeTimers();

  globals.Worker = FakeWarmupWorker as unknown as typeof Worker;
  globals.window = { location: { origin: 'https://active-job.fm27.test' } };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      serviceWorker: {
        controller: null,
        addEventListener: () => {},
      },
    },
  });

  try {
    // 1. Schedule warmup before a job starts, then start a job before the 5s fallback fires.
    warmBrowserDecoder();
    assert.equal(fakeTimers.activeCount(), 1);
    assert.equal(fakeTimers.timers[0]?.delayMs, 5000);

    const activeJob = decodeFmSaveInBrowserWorker(new File(['x'], 'active.fm'), undefined, {
      workerFactory: () => new FakeDecodeWorker() as unknown as Worker,
      documentTarget: null,
      inactivityTimeoutMs: 60_000,
      hardCeilingMs: 120_000,
    });
    assert.equal(decodeWorkerPosted.length, 1);

    // Firing the 5s fallback while isJobActive is true must skip postMessage.
    assert.equal(fakeTimers.fireByDelay(5000), 1);
    assert.equal(warmupPosted.length, 0, 'fallback timer must skip warmup during active job');

    // Calling warmBrowserDecoder directly while a job is active must also be a no-op.
    warmBrowserDecoder();
    assert.equal(warmupPosted.length, 0, 'entry guard must skip warmup during active job');

    cancelFmSaveDecode();
    await assert.rejects(() => activeJob, /CANCELLED_BY_USER/);
  } finally {
    fakeTimers.restore();
    cancelFmSaveDecode();
    globals.Worker = originalWorker;
    globals.window = originalWindow;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  }
});

test('R572: late controllerchange after 5s fallback timer posts zero duplicate warmup messages and cancel cleans up waiters', () => {
  const posted: Array<{ type?: string; requestId?: number }> = [];
  const controllerListeners = new Set<() => void>();

  class FakeWorker {
    postMessage(message: { type?: string; requestId?: number }) {
      posted.push(message);
    }
    terminate() {}
  }

  const globals = globalThis as unknown as {
    Worker?: typeof Worker;
    window?: unknown;
    navigator?: unknown;
  };
  const originalWorker = globals.Worker;
  const originalWindow = globals.window;
  const originalNavigator = globals.navigator;
  const fakeTimers = installFakeTimers();

  globals.Worker = FakeWorker as unknown as typeof Worker;
  globals.window = { location: { origin: 'https://late-sw.fm27.test' } };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      serviceWorker: {
        controller: null,
        addEventListener: (type: string, listener: () => void) => {
          if (type === 'controllerchange') controllerListeners.add(listener);
        },
        removeEventListener: (type: string, listener: () => void) => {
          if (type === 'controllerchange') controllerListeners.delete(listener);
        },
      },
    },
  });

  try {
    warmBrowserDecoder();
    assert.equal(controllerListeners.size, 1);
    assert.equal(fakeTimers.activeCount(), 1);

    // 5s fallback fires: must post once AND remove controllerchange listener.
    assert.equal(fakeTimers.fireByDelay(5000), 1);
    assert.equal(posted.length, 1);
    assert.equal(
      controllerListeners.size,
      0,
      'fallbackTimer callback must remove the controllerchange listener',
    );

    // Simulate a late controllerchange event firing afterward: zero extra posts.
    for (const listener of [...controllerListeners]) listener();
    assert.equal(posted.length, 1);

    // Cancel resets state; a new warmup followed by cancelFmSaveDecode clears pending timer & listener.
    cancelFmSaveDecode();
    warmBrowserDecoder();
    assert.equal(controllerListeners.size, 1);
    assert.equal(fakeTimers.activeCount(), 1);

    cancelFmSaveDecode();
    assert.equal(
      controllerListeners.size,
      0,
      'terminateSharedDecoderWorker must remove pending controllerchange listener',
    );
    assert.equal(
      fakeTimers.activeCount(),
      0,
      'terminateSharedDecoderWorker must clear pending fallback timer',
    );
  } finally {
    fakeTimers.restore();
    cancelFmSaveDecode();
    globals.Worker = originalWorker;
    globals.window = originalWindow;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  }
});

test('R572: offline warmup worker_init_failed and worker error reset decoderWarmupPosted so retries succeed', () => {
  const workers: Array<{
    posted: Array<Record<string, unknown>>;
    terminated: number;
    emit: (type: 'message' | 'error', event: unknown) => void;
    listenerCount: (type: string) => number;
  }> = [];

  class FakeEventWorker {
    public readonly posted: Array<Record<string, unknown>> = [];
    public terminated = 0;
    private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

    constructor() {
      workers.push(this);
    }

    addEventListener(type: string, listener: (event: unknown) => void) {
      const set = this.listeners.get(type) ?? new Set();
      set.add(listener);
      this.listeners.set(type, set);
    }

    removeEventListener(type: string, listener: (event: unknown) => void) {
      this.listeners.get(type)?.delete(listener);
    }

    postMessage(msg: Record<string, unknown>) {
      this.posted.push(msg);
    }

    terminate() {
      this.terminated += 1;
    }

    emit(type: 'message' | 'error', event: unknown) {
      for (const listener of [...(this.listeners.get(type) ?? [])]) {
        listener(event);
      }
    }

    listenerCount(type: string) {
      return this.listeners.get(type)?.size ?? 0;
    }
  }

  const globals = globalThis as unknown as {
    Worker?: typeof Worker;
    window?: unknown;
    navigator?: unknown;
  };
  const originalWorker = globals.Worker;
  const originalWindow = globals.window;
  const originalNavigator = globals.navigator;

  globals.Worker = FakeEventWorker as unknown as typeof Worker;
  globals.window = { location: { origin: 'https://offline-retry.fm27.test' } };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      onLine: true,
      serviceWorker: { controller: { state: 'activated' } },
    },
  });

  try {
    // 1. Offline warmup fails with worker_init_failed -> flag resets so retry posts again.
    warmBrowserDecoder();
    assert.equal(workers.length, 1);
    assert.equal(workers[0]!.posted.length, 1);
    const firstId = workers[0]!.posted[0]!.requestId as number;

    // Unrelated requestId is ignored.
    workers[0]!.emit('message', {
      data: { type: 'error', errorCode: 'worker_init_failed', requestId: firstId + 99 },
    });
    warmBrowserDecoder();
    assert.equal(workers[0]!.posted.length, 1, 'mismatched error requestId must be ignored');

    // Correlated worker_init_failed resets decoderWarmupPosted.
    workers[0]!.emit('message', {
      data: { type: 'error', errorCode: 'worker_init_failed', requestId: firstId },
    });
    assert.equal(workers[0]!.listenerCount('message'), 0);
    assert.equal(workers[0]!.listenerCount('error'), 0);

    // Retry posts a fresh correlated warmup message.
    warmBrowserDecoder();
    assert.equal(workers[0]!.posted.length, 2);
    const secondId = workers[0]!.posted[1]!.requestId as number;
    assert.notEqual(secondId, firstId);

    // 2. Worker error event resets flag and terminates idle worker so next warmup spawns a fresh worker.
    workers[0]!.emit('error', { message: 'Worker crashed' });
    assert.equal(workers[0]!.terminated, 1);

    warmBrowserDecoder();
    assert.equal(workers.length, 2);
    assert.equal(workers[1]!.posted.length, 1);
  } finally {
    cancelFmSaveDecode();
    globals.Worker = originalWorker;
    globals.window = originalWindow;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  }
});

test('R572: releaseWorkerOnReady terminates worker on correlated ready unless upgraded to resident warmup', () => {
  const workers: Array<{
    posted: Array<Record<string, unknown>>;
    terminated: number;
    emit: (type: 'message' | 'error', event: unknown) => void;
  }> = [];

  class FakeEventWorker {
    public readonly posted: Array<Record<string, unknown>> = [];
    public terminated = 0;
    private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

    constructor() {
      workers.push(this);
    }

    addEventListener(type: string, listener: (event: unknown) => void) {
      const set = this.listeners.get(type) ?? new Set();
      set.add(listener);
      this.listeners.set(type, set);
    }

    removeEventListener(type: string, listener: (event: unknown) => void) {
      this.listeners.get(type)?.delete(listener);
    }

    postMessage(msg: Record<string, unknown>) {
      this.posted.push(msg);
    }

    terminate() {
      this.terminated += 1;
    }

    emit(type: 'message' | 'error', event: unknown) {
      for (const listener of [...(this.listeners.get(type) ?? [])]) {
        listener(event);
      }
    }
  }

  const globals = globalThis as unknown as {
    Worker?: typeof Worker;
    window?: unknown;
    navigator?: unknown;
  };
  const originalWorker = globals.Worker;
  const originalWindow = globals.window;
  const originalNavigator = globals.navigator;

  globals.Worker = FakeEventWorker as unknown as typeof Worker;
  globals.window = { location: { origin: 'https://low-ram.fm27.test' } };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      onLine: true,
      serviceWorker: { controller: { state: 'activated' } },
    },
  });

  try {
    // Cache-only prewarm terminates the worker once ready so RAM is released.
    warmBrowserDecoder({ releaseWorkerOnReady: true });
    assert.equal(workers.length, 1);
    const firstId = workers[0]!.posted[0]!.requestId as number;
    workers[0]!.emit('message', {
      data: {
        type: 'ready',
        requestId: firstId,
        pyodideVersion: '314.0.8',
        fmsaveVersion: '0.20.0',
      },
    });
    assert.equal(workers[0]!.terminated, 1, 'cache-only warmup must release worker on ready');

    // If upgraded to resident warmup (e.g. user clicked import picker) before ready, worker stays alive.
    warmBrowserDecoder({ releaseWorkerOnReady: true });
    warmBrowserDecoder();
    assert.equal(workers.length, 2);
    const secondId = workers[1]!.posted[0]!.requestId as number;
    workers[1]!.emit('message', {
      data: {
        type: 'ready',
        requestId: secondId,
        pyodideVersion: '314.0.8',
        fmsaveVersion: '0.20.0',
      },
    });
    assert.equal(
      workers[1]!.terminated,
      0,
      'resident warmup upgrade must keep the worker alive for imminent decode',
    );
  } finally {
    cancelFmSaveDecode();
    globals.Worker = originalWorker;
    globals.window = originalWindow;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  }
});

test('R572: correlated replayed boot and broadcast install stages update onProgress and reset the 150s inactivity watchdog', async () => {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const posted: Array<Record<string, unknown>> = [];
  const fakeWorker = {
    addEventListener(type: string, listener: (event: unknown) => void) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      listeners.get(type)?.delete(listener);
    },
    postMessage(msg: Record<string, unknown>) {
      posted.push(msg);
    },
    terminate() {},
  };
  const emitMessage = (data: Record<string, unknown>) => {
    for (const listener of [...(listeners.get('message') ?? [])]) {
      listener({ data });
    }
  };

  const fakeTimers = installFakeTimers();
  let nowMs = 0;
  const stages: Array<{ stage: string; stageCode?: string; label: string }> = [];

  try {
    const decodePromise = decodeFmSaveInBrowserWorker(
      new File(['fm'], 'cold.fm'),
      (stage) => {
        stages.push({ stage: stage.stage, stageCode: stage.stageCode, label: stage.label });
      },
      {
        workerFactory: () => fakeWorker as unknown as Worker,
        documentTarget: null,
        now: () => nowMs,
      },
    );

    const requestId = posted[0]!.requestId as number;
    const initialInactivity = fakeTimers.timers.find((t) => t.delayMs === 150_000 && !t.cleared);
    assert.ok(initialInactivity, 'must arm 150s inactivity watchdog');

    // Replayed boot stage arrives with parse_fm requestId -> updates progress and resets watchdog.
    nowMs = 60_000;
    emitMessage({
      type: 'stage',
      stage: 'boot',
      stageCode: 'boot',
      label: 'Starting the local save reader on your device…',
      requestId,
    });
    assert.equal(initialInactivity.cleared, true, 'boot stage must reset 150s inactivity timer');
    const afterBootInactivity = fakeTimers.timers.find((t) => t.delayMs === 150_000 && !t.cleared);
    assert.ok(afterBootInactivity);

    // Broadcast install stage arrives -> updates progress and resets watchdog again.
    nowMs = 120_000;
    emitMessage({
      type: 'stage',
      stage: 'install',
      stageCode: 'install',
      label: 'Loading Football Manager save tools on your device…',
      requestId,
    });
    assert.equal(
      afterBootInactivity.cleared,
      true,
      'install stage must reset 150s inactivity timer',
    );
    assert.deepEqual(
      stages.map((s) => s.stage),
      ['boot', 'install'],
    );

    emitMessage({
      type: 'result',
      requestId,
      data: { meta: { clubName: 'Test FC' }, players: [] },
    });
    const decoded = await decodePromise;
    assert.equal((decoded as { meta?: { clubName?: string } }).meta?.clubName, 'Test FC');
  } finally {
    fakeTimers.restore();
    cancelFmSaveDecode();
  }
});
