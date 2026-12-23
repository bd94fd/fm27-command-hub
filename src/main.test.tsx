/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  screen,
  waitFor,
  type ComponentTestHarness,
} from './test/domTestHarness';
import { buildShareSummary, encodeShareSummary } from './utils/shareSummary';
import { clearLastErrorReport, getLastErrorReport } from './utils/errorReport';
import { initTelemetry, resetTelemetryStateForTests } from './utils/telemetry';

// Stub Vite CSS side-effect imports (`import './index.css'`) when running in Node.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', source: 'export {};', shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

describe('src/main.tsx bootstrap, share-link isolation, error reporting, and telemetry scheduling (R415)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders initial ?share= view into #root without activating hub runtime, then activates hub runtime on demand', async () => {
    const summary = buildShareSummary({
      clubName: 'KVV Zelzate',
      saveDate: '14 Feb 2027',
      players: [{ name: 'Alex Mercer', position: 'ST', rating: 7.45 }],
      staff: [{ id: 1 }],
      generatedAt: new Date('2026-12-15T10:00:00Z'),
    });
    const token = encodeShareSummary(summary);
    assert.ok(token, 'Expected valid encoded share token');

    harness.window.history.replaceState({}, '', `/?share=${encodeURIComponent(token)}`);
    const rootDiv = harness.document.createElement('div');
    rootDiv.id = 'root';
    harness.document.body.appendChild(rootDiv);

    let mainMod!: typeof import('./main.tsx');
    await act(async () => {
      mainMod = await import('./main.tsx');
    });

    // Initial share-link boot renders SharedReportView inside #root
    const clubHeading = await screen.findByText('KVV Zelzate', {}, { timeout: 5000 });
    assert.ok(clubHeading);

    // Entering the hub via the "Open FM27 Command Hub" button invokes handleEnterHub -> activateHubRuntime
    const openHubBtn = screen.getByRole('button', { name: /Open FM27 Command Hub/i });
    await act(async () => {
      fireEvent.click(openHubBtn);
      await harness.flushMicrotasks(6);
    });

    // Repeat calls to activateHubRuntime are idempotent no-ops
    assert.doesNotThrow(() => mainMod.activateHubRuntime());
  });

  test('installDeferredGlobalErrorReporting forwards window.error and unhandledrejection events', async () => {
    const mainMod = await import('./main.tsx');

    const origWarn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };

    try {
      mainMod.installDeferredGlobalErrorReporting();

      const errEvent = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(errEvent, 'error', { value: new Error('main-boot-boom') });
      harness.window.dispatchEvent(errEvent);

      await waitFor(() => {
        const last = getLastErrorReport();
        assert.ok(last);
        assert.equal(last.error.message, 'main-boot-boom');
      });

      // Second install exercises the unhandledrejection listener path
      mainMod.installDeferredGlobalErrorReporting();
      const rejEvent = new harness.window.Event('unhandledrejection') as PromiseRejectionEvent;
      Object.defineProperty(rejEvent, 'reason', { value: new Error('main-promise-boom') });
      harness.window.dispatchEvent(rejEvent);

      await waitFor(() => {
        const last = getLastErrorReport();
        assert.ok(last);
        assert.equal(last.error.message, 'main-promise-boom');
      });

      assert.ok(warnings.length >= 2);
    } finally {
      console.warn = origWarn;
    }
  });

  test('R496: deferred startup errors buffer into Sentry queuedExceptions and flush once Sentry initializes', async () => {
    const mainMod = await import('./main.tsx');
    resetTelemetryStateForTests();
    clearLastErrorReport();

    const origWarn = console.warn;
    console.warn = () => {};
    const capturedSentryErrors: Array<{ error: unknown; context?: unknown }> = [];

    try {
      mainMod.installDeferredGlobalErrorReporting();

      const errEvent = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(errEvent, 'error', { value: new Error('cold-start-sentry-crash') });
      harness.window.dispatchEvent(errEvent);

      await waitFor(() => {
        assert.equal(getLastErrorReport()?.error.message, 'cold-start-sentry-crash');
      });

      const result = await initTelemetry(
        { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
        {
          loadSentry: async () => ({
            init: () => {},
            captureException: (error, context) => {
              capturedSentryErrors.push({ error, context });
            },
          }),
        },
      );

      assert.equal(result.sentry, true);
      assert.ok(
        capturedSentryErrors.some(
          (entry) =>
            entry.error instanceof Error && entry.error.message.includes('cold-start-sentry-crash'),
        ),
        'Expected deferred startup error to flush into Sentry on initialization',
      );
    } finally {
      console.warn = origWarn;
      resetTelemetryStateForTests();
      clearLastErrorReport();
    }
  });

  test('R436: installDeferredGlobalErrorReporting ignores benign ResizeObserver loop warnings', async () => {
    const mainMod = await import('./main.tsx');
    clearLastErrorReport();

    const origWarn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };

    try {
      mainMod.installDeferredGlobalErrorReporting();

      const roEvent = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(roEvent, 'error', { value: null });
      Object.defineProperty(roEvent, 'message', {
        value: 'ResizeObserver loop completed with undelivered notifications.',
      });
      harness.window.dispatchEvent(roEvent);

      const roLimitEvent = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(roLimitEvent, 'error', {
        value: new Error('ResizeObserver loop limit exceeded'),
      });
      harness.window.dispatchEvent(roLimitEvent);

      await harness.flushMicrotasks(6);
      assert.equal(warnings.length, 0);
      assert.equal(getLastErrorReport(), null);
      assert.equal(harness.fetchStub.calls.length, 0);
    } finally {
      console.warn = origWarn;
      clearLastErrorReport();
    }
  });

  test('scheduleDeferredClientTelemetry uses requestAnimationFrame + requestIdleCallback and falls back to setTimeout', async () => {
    const mainMod = await import('./main.tsx');

    // Branch 1: requestAnimationFrame + requestIdleCallback present
    let idleScheduled = 0;
    const origIdle = harness.window.requestIdleCallback;
    Object.defineProperty(harness.window, 'requestIdleCallback', {
      value: (cb: IdleRequestCallback) => {
        idleScheduled += 1;
        cb({ didTimeout: false, timeRemaining: () => 50 });
        return 1;
      },
      configurable: true,
      writable: true,
    });

    mainMod.scheduleDeferredClientTelemetry();
    harness.animationFrame.flush();
    await harness.flushMicrotasks(4);
    assert.equal(idleScheduled, 1);

    // Branch 2: neither requestAnimationFrame nor requestIdleCallback present -> setTimeout(cb, 2000)
    const origRaf = harness.window.requestAnimationFrame;
    const origSetTimeout = harness.window.setTimeout;
    const timeoutDelays: number[] = [];

    Object.defineProperty(harness.window, 'requestAnimationFrame', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(harness.window, 'requestIdleCallback', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(harness.window, 'setTimeout', {
      value: (cb: () => void, delay?: number) => {
        timeoutDelays.push(delay ?? 0);
        cb();
        return 1;
      },
      configurable: true,
      writable: true,
    });

    try {
      mainMod.scheduleDeferredClientTelemetry();
      await harness.flushMicrotasks(4);
      assert.deepEqual(timeoutDelays, [2000]);
    } finally {
      Object.defineProperty(harness.window, 'requestIdleCallback', {
        value: origIdle,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(harness.window, 'requestAnimationFrame', {
        value: origRaf,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(harness.window, 'setTimeout', {
        value: origSetTimeout,
        configurable: true,
        writable: true,
      });
    }
  });

  test('R739: installDeferredGlobalErrorReporting guards rapid startup errors with one import, deduplicates within 5s, and never imports telemetry.ts when opted out', async () => {
    const mainMod = await import('./main.tsx');
    const { setUsageSignalsEnabled, resetUsageSignalStateForTests } =
      await import('./utils/usageSignals.ts');
    clearLastErrorReport();
    resetUsageSignalStateForTests();

    const origWarn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };

    let errorReportImports = 0;
    let telemetryImports = 0;
    let resolveImport!: (mod: typeof import('./utils/errorReport.ts')) => void;
    const errorReportMod = await import('./utils/errorReport.ts');

    setUsageSignalsEnabled(false, harness.window.localStorage);

    const teardown = mainMod.installDeferredGlobalErrorReporting({
      loadErrorReport: () => {
        errorReportImports += 1;
        return new Promise((resolve) => {
          resolveImport = resolve;
        });
      },
      loadTelemetry: async () => {
        telemetryImports += 1;
        return await import('./utils/telemetry.ts');
      },
    });

    try {
      const duplicateErr = new Error('rapid-startup-duplicate');
      for (let i = 0; i < 3; i += 1) {
        const errEvent = new harness.window.Event('error') as ErrorEvent;
        Object.defineProperty(errEvent, 'error', { value: duplicateErr });
        harness.window.dispatchEvent(errEvent);
      }

      // Synchronous in-flight guard ensures only ONE dynamic import was triggered
      assert.equal(errorReportImports, 1);

      resolveImport(errorReportMod);
      await waitFor(() => {
        assert.equal(getLastErrorReport()?.error.message, 'rapid-startup-duplicate');
      });
      await harness.flushMicrotasks(6);

      // 5-second dedupe window collapsed all 3 identical rapid errors to 1 warning
      const matchingWarnings = warnings.filter(
        (args) => String(args[1] ?? '') === 'rapid-startup-duplicate',
      );
      assert.equal(matchingWarnings.length, 1);
      // Opted-out session must never dynamically import telemetry.ts
      assert.equal(telemetryImports, 0);
    } finally {
      teardown();
      console.warn = origWarn;
      clearLastErrorReport();
      resetUsageSignalStateForTests();
    }
  });
});
