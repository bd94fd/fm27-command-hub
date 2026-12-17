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
    assert.deepEqual(posted[0], {
      type: 'warmup',
      origin: 'https://phone.fm27.test',
    });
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
    assert.deepEqual(posted[0], {
      type: 'warmup',
      origin: 'https://controlled.fm27.test',
    });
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
