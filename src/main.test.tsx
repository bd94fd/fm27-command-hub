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
import {
  resetUsageSignalStateForTests,
  RETURN_SIGNAL_STORAGE_KEY,
  SESSION_STARTED_STORAGE_KEY,
} from './utils/usageSignals';

let speedInsightsModuleLoads = 0;

// Stub Vite CSS side-effect imports (`import './index.css'`) and @vercel/speed-insights/react when running in Node.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', source: 'export {};', shortCircuit: true };
    }
    if (url.includes('@vercel/speed-insights')) {
      speedInsightsModuleLoads += 1;
      return {
        format: 'module',
        source:
          'import React from "react"; export function SpeedInsights() { return React.createElement("div", { "data-testid": "gated-speed-insights-mounted" }); }',
        shortCircuit: true,
      };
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
    clearLastErrorReport();
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();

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

    const windowAddedEvents: string[] = [];
    const documentAddedEvents: string[] = [];
    const origWindowAdd = harness.window.addEventListener.bind(harness.window);
    const origDocAdd = harness.document.addEventListener.bind(harness.document);
    harness.window.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      windowAddedEvents.push(type);
      return origWindowAdd(type, listener, options);
    }) as typeof harness.window.addEventListener;
    harness.document.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      documentAddedEvents.push(type);
      return origDocAdd(type, listener, options);
    }) as typeof harness.document.addEventListener;

    let idleTelemetryScheduled = 0;
    const origIdle = harness.window.requestIdleCallback;
    Object.defineProperty(harness.window, 'requestIdleCallback', {
      value: (cb: IdleRequestCallback) => {
        idleTelemetryScheduled += 1;
        cb({ didTimeout: false, timeRemaining: () => 50 });
        return 1;
      },
      configurable: true,
      writable: true,
    });

    const origWarn = console.warn;
    console.warn = () => {};

    try {
      let mainMod!: typeof import('./main.tsx');
      await act(async () => {
        mainMod = await import('./main.tsx');
        await harness.flushMicrotasks(6);
      });

      // Initial share-link boot renders SharedReportView inside #root
      const clubHeading = await screen.findByText('KVV Zelzate');
      assert.ok(clubHeading);

      // Dormancy assertions BEFORE clicking "Open FM27 Command Hub":
      // 1. Global error reporting listeners are not registered and dispatched errors are ignored
      assert.equal(windowAddedEvents.includes('error'), false);
      assert.equal(windowAddedEvents.includes('unhandledrejection'), false);
      const preClickErr = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(preClickErr, 'error', { value: new Error('pre-hub-share-error') });
      harness.window.dispatchEvent(preClickErr);
      await harness.flushMicrotasks(6);
      assert.equal(getLastErrorReport(), null);

      // 2. Usage signal lifecycle listeners and analytics storage keys remain dormant
      assert.equal(windowAddedEvents.includes('pagehide'), false);
      assert.equal(windowAddedEvents.includes('storage'), false);
      assert.equal(documentAddedEvents.includes('visibilitychange'), false);
      assert.equal(harness.window.localStorage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
      assert.equal(harness.window.sessionStorage.getItem(SESSION_STARTED_STORAGE_KEY), null);

      // 3. Deferred client telemetry is not scheduled
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
      assert.equal(idleTelemetryScheduled, 0);

      // 4. GatedSpeedInsights is not mounted and @vercel/speed-insights/react is not loaded
      assert.equal(speedInsightsModuleLoads, 0);
      assert.equal(screen.queryByTestId('gated-speed-insights-mounted'), null);

      // Entering the hub via the "Open FM27 Command Hub" button invokes handleEnterHub -> activateHubRuntime
      const openHubBtn = screen.getByRole('button', { name: /Open FM27 Command Hub/i });
      await act(async () => {
        fireEvent.click(openHubBtn);
        await harness.flushMicrotasks(10);
      });

      // Activation assertions AFTER clicking "Open FM27 Command Hub":
      // 1. Global error reporting listeners are registered and capture errors
      assert.equal(windowAddedEvents.includes('error'), true);
      assert.equal(windowAddedEvents.includes('unhandledrejection'), true);
      const postClickErr = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(postClickErr, 'error', {
        value: new Error('post-hub-activation-error'),
      });
      harness.window.dispatchEvent(postClickErr);
      await waitFor(() => {
        assert.equal(getLastErrorReport()?.error.message, 'post-hub-activation-error');
      });

      // 2. Usage signal lifecycle listeners are installed
      await waitFor(() => {
        assert.equal(windowAddedEvents.includes('pagehide'), true);
        assert.equal(windowAddedEvents.includes('storage'), true);
        assert.equal(documentAddedEvents.includes('visibilitychange'), true);
      });

      // 3. Deferred client telemetry is scheduled
      harness.animationFrame.flush();
      await waitFor(() => {
        assert.ok(idleTelemetryScheduled >= 1);
      });

      // 4. GatedSpeedInsights mounts and loads @vercel/speed-insights/react
      const mountedSpeedInsights = await screen.findByTestId('gated-speed-insights-mounted');
      assert.ok(mountedSpeedInsights);
      assert.ok(speedInsightsModuleLoads >= 1);

      // Repeat calls to activateHubRuntime are idempotent no-ops
      assert.doesNotThrow(() => mainMod.activateHubRuntime());
    } finally {
      console.warn = origWarn;
      harness.window.addEventListener = origWindowAdd;
      harness.document.addEventListener = origDocAdd;
      Object.defineProperty(harness.window, 'requestIdleCallback', {
        value: origIdle,
        configurable: true,
        writable: true,
      });
      clearLastErrorReport();
      resetUsageSignalStateForTests();
      resetTelemetryStateForTests();
    }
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

  test('installDeferredGlobalErrorReporting sends minimal redacted inline fallback when loadErrorReport rejects and blocks when opted out, DNT/GPC, or ?share= is active', async () => {
    const mainMod = await import('./main.tsx');
    clearLastErrorReport();
    resetUsageSignalStateForTests();

    const rejectLoadErrorReport = () =>
      Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

    const origGpc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'globalPrivacyControl');
    const origDnt = Object.getOwnPropertyDescriptor(globalThis.navigator, 'doNotTrack');

    try {
      // 1. Enabled Hub session -> posts minimal redacted payload without userAgent or createdAtIso
      harness.window.history.replaceState({}, '', '/hub?tab=analyst&token=secret123');
      const teardown1 = mainMod.installDeferredGlobalErrorReporting({
        loadErrorReport: rejectLoadErrorReport,
      });
      const errEvent1 = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(errEvent1, 'error', {
        value: new Error('token=super-secret-value crashed reading career_save.fm'),
      });
      harness.window.dispatchEvent(errEvent1);

      await waitFor(() => {
        assert.equal(harness.fetchStub.calls.length, 1);
      });
      const [call] = harness.fetchStub.calls;
      assert.equal(call.url, '/api/fm27/client-error');
      assert.equal(call.init?.method, 'POST');
      assert.equal(call.init?.keepalive, true);
      const headers1 = (call.init?.headers ?? {}) as Record<string, string>;
      assert.equal('x-hub-access-token' in headers1, false);
      const body = JSON.parse(String(call.init?.body ?? '{}')) as {
        report: Record<string, unknown>;
      };
      assert.equal('userAgent' in body.report, false);
      assert.equal('createdAtIso' in body.report, false);
      assert.equal(body.report.scope, 'window.error');
      assert.equal(body.report.route, '/hub');
      const errDetails = body.report.error as { name: string; message: string };
      assert.equal(errDetails.message.includes('super-secret-value'), false);
      assert.equal(errDetails.message.includes('career_save.fm'), false);
      assert.match(errDetails.message, /\[redacted\]/);
      teardown1();

      // 1b. Stored hub access token is trimmed and forwarded in x-hub-access-token
      harness.fetchStub.calls.length = 0;
      harness.window.localStorage.setItem('fm27_hub_access_token_v1', '  deferred-token-456 \n');
      const teardown1b = mainMod.installDeferredGlobalErrorReporting({
        loadErrorReport: rejectLoadErrorReport,
      });
      const errEvent1b = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(errEvent1b, 'error', {
        value: new Error('chunk fetch failed'),
      });
      harness.window.dispatchEvent(errEvent1b);

      await waitFor(() => {
        assert.equal(harness.fetchStub.calls.length, 1);
      });
      const headers1b = (harness.fetchStub.calls[0].init?.headers ?? {}) as Record<string, string>;
      assert.equal(headers1b['x-hub-access-token'], 'deferred-token-456');
      teardown1b();
      harness.window.localStorage.removeItem('fm27_hub_access_token_v1');

      // 2. Opted out via localStorage -> 0 fetch calls
      harness.fetchStub.calls.length = 0;
      harness.window.localStorage.setItem('fm27_usage_signals_v1', 'off');
      const teardown2 = mainMod.installDeferredGlobalErrorReporting({
        loadErrorReport: rejectLoadErrorReport,
      });
      const errEvent2 = new harness.window.Event('unhandledrejection') as PromiseRejectionEvent;
      Object.defineProperty(errEvent2, 'reason', { value: new Error('opted-out-boom') });
      harness.window.dispatchEvent(errEvent2);
      await harness.flushMicrotasks(6);
      assert.equal(harness.fetchStub.calls.length, 0);
      teardown2();

      // 3. GPC active -> 0 fetch calls
      harness.window.localStorage.setItem('fm27_usage_signals_v1', 'on');
      Object.defineProperty(globalThis.navigator, 'globalPrivacyControl', {
        value: true,
        configurable: true,
      });
      const teardown3 = mainMod.installDeferredGlobalErrorReporting({
        loadErrorReport: rejectLoadErrorReport,
      });
      const errEvent3 = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(errEvent3, 'error', { value: new Error('gpc-boom') });
      harness.window.dispatchEvent(errEvent3);
      await harness.flushMicrotasks(6);
      assert.equal(harness.fetchStub.calls.length, 0);
      teardown3();

      // 4. DNT active -> 0 fetch calls
      Object.defineProperty(globalThis.navigator, 'globalPrivacyControl', {
        value: false,
        configurable: true,
      });
      Object.defineProperty(globalThis.navigator, 'doNotTrack', {
        value: '1',
        configurable: true,
      });
      const teardown4 = mainMod.installDeferredGlobalErrorReporting({
        loadErrorReport: rejectLoadErrorReport,
      });
      const errEvent4 = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(errEvent4, 'error', { value: new Error('dnt-boom') });
      harness.window.dispatchEvent(errEvent4);
      await harness.flushMicrotasks(6);
      assert.equal(harness.fetchStub.calls.length, 0);
      teardown4();

      // 5. ?share= mode active -> 0 fetch calls
      Object.defineProperty(globalThis.navigator, 'doNotTrack', {
        value: '0',
        configurable: true,
      });
      harness.window.history.replaceState({}, '', '/?share=readonlyToken123');
      const teardown5 = mainMod.installDeferredGlobalErrorReporting({
        loadErrorReport: rejectLoadErrorReport,
      });
      const errEvent5 = new harness.window.Event('error') as ErrorEvent;
      Object.defineProperty(errEvent5, 'error', { value: new Error('share-boom') });
      harness.window.dispatchEvent(errEvent5);
      await harness.flushMicrotasks(6);
      assert.equal(harness.fetchStub.calls.length, 0);
      teardown5();
    } finally {
      if (origGpc) {
        Object.defineProperty(globalThis.navigator, 'globalPrivacyControl', origGpc);
      } else {
        Reflect.deleteProperty(globalThis.navigator, 'globalPrivacyControl');
      }
      if (origDnt) {
        Object.defineProperty(globalThis.navigator, 'doNotTrack', origDnt);
      } else {
        Reflect.deleteProperty(globalThis.navigator, 'doNotTrack');
      }
      harness.window.history.replaceState({}, '', '/');
      clearLastErrorReport();
      resetUsageSignalStateForTests();
    }
  });
});
