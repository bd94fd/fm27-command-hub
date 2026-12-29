import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { AppErrorBoundary } from './AppErrorBoundary.tsx';
import { clearLastErrorReport, getLastErrorReport } from '../utils/errorReport.ts';
import {
  initTelemetry,
  resetTelemetryStateForTests,
  type SentryCaptureContext,
} from '../utils/telemetry.ts';
import {
  resetUsageSignalStateForTests,
  setUsageSignalsEnabled,
  type UsageStorage,
} from '../utils/usageSignals.ts';

class FakeStorage implements UsageStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe('AppErrorBoundary Sentry capture', () => {
  let originalWindow: PropertyDescriptor | undefined;
  let originalLocalStorage: PropertyDescriptor | undefined;
  let originalNavigator: PropertyDescriptor | undefined;
  let originalConsoleError: typeof console.error;

  beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    originalConsoleError = console.error;
    console.error = () => {};

    const storage = new FakeStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {},
      configurable: true,
      writable: true,
    });
    clearLastErrorReport();
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
  });

  afterEach(() => {
    console.error = originalConsoleError;
    clearLastErrorReport();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  test('componentDidCatch reports sanitized error and redacted componentStack to Sentry while still calling sendErrorReport', async () => {
    const fetchUrls: string[] = [];
    const storage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'window', {
      value: {
        localStorage: storage,
        location: { pathname: '/tactics' },
        fetch: async (url: string) => {
          fetchUrls.push(String(url));
          return new Response('{}', { status: 200 });
        },
      },
      configurable: true,
      writable: true,
    });

    const sentryCalls: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];
    await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (exception, context) => {
            sentryCalls.push({ exception, context });
          },
        }),
      },
    );

    const boundary = new AppErrorBoundary({
      children: null,
      scopeLabel: 'Tactical War Room',
      mode: 'overlay',
    });
    let updatedReport: unknown = null;
    boundary.setState = ((partial: { lastReport?: unknown }) => {
      updatedReport = partial.lastReport ?? null;
    }) as typeof boundary.setState;

    const crash = new Error('Crash rendering club "KVV Zelzate" from auto_save.fm');
    boundary.componentDidCatch(crash, {
      componentStack:
        '\n    at PitchBuilder (/Users/bob/src/PitchBuilder.tsx:42:9)\n    at player "John Smith" card',
    });
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(fetchUrls.length, 1);
    assert.match(fetchUrls[0], /\/api\/fm27\/client-error$/);
    assert.ok(getLastErrorReport());
    assert.ok(updatedReport);

    assert.equal(sentryCalls.length, 1);
    const [call] = sentryCalls;
    assert.ok(call.exception instanceof Error);
    assert.doesNotMatch(call.exception.message, /KVV Zelzate/);
    assert.doesNotMatch(call.exception.message, /auto_save\.fm/);
    assert.deepEqual(call.context?.tags, {
      scope: 'Tactical War Room',
      mode: 'overlay',
      component: 'AppErrorBoundary',
    });
    const stack = String(call.context?.extra?.componentStack ?? '');
    assert.doesNotMatch(stack, /\/Users\/bob/);
    assert.doesNotMatch(stack, /John Smith/);
    assert.match(stack, /PitchBuilder/);
  });

  test('componentDidCatch skips Sentry and client-error POST when usage signals are disabled or in ?share= mode and never throws if Sentry fails', async () => {
    const fetchUrls: string[] = [];
    const mockLocation = { pathname: '/squad', search: '' };
    const storage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'window', {
      value: {
        localStorage: storage,
        location: mockLocation,
        fetch: async (url: string) => {
          fetchUrls.push(String(url));
          return new Response('{}', { status: 200 });
        },
      },
      configurable: true,
      writable: true,
    });

    const sentryCalls: unknown[] = [];
    await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (ex) => {
            sentryCalls.push(ex);
            throw new Error('sentry down');
          },
        }),
      },
    );

    const boundary = new AppErrorBoundary({
      children: null,
      scopeLabel: 'Squad Analytics',
    });
    boundary.setState = (() => {}) as typeof boundary.setState;

    // Opted out -> no Sentry call and no /api/fm27/client-error POST, local report still remembered
    setUsageSignalsEnabled(false);
    boundary.componentDidCatch(new Error('opted out crash'), { componentStack: '\n  at Squad' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(sentryCalls.length, 0);
    assert.equal(fetchUrls.length, 0);
    assert.equal(getLastErrorReport()?.scope, 'Squad Analytics');

    // Share-link mode -> no Sentry call and no /api/fm27/client-error POST even when usage signals are on
    clearLastErrorReport();
    setUsageSignalsEnabled(true);
    mockLocation.search = '?share=token123';
    boundary.componentDidCatch(new Error('share link crash'), { componentStack: '\n  at Share' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(sentryCalls.length, 0);
    assert.equal(fetchUrls.length, 0);
    assert.equal(getLastErrorReport()?.scope, 'Squad Analytics');

    // Opted in and normal Hub session, Sentry throws -> boundary does not throw and posts once
    mockLocation.search = '';
    assert.doesNotThrow(() =>
      boundary.componentDidCatch(new Error('throwing sentry'), { componentStack: '\n  at Squad' }),
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(sentryCalls.length, 1);
    assert.equal(fetchUrls.length, 1);
    assert.match(fetchUrls[0], /\/api\/fm27\/client-error$/);
  });

  test('R359: AppErrorBoundary keeps a minimal inline fallback when the lazy recovery chunk cannot load', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const boundary = new AppErrorBoundary({
      children: null,
      scopeLabel: 'Tactical War Room',
      mode: 'overlay',
      onClose: () => {},
    });
    boundary.state = {
      hasError: true,
      errorMessage: 'Offline chunk error',
      lastReport: null,
      isDemoMode: false,
      retryCount: 0,
    };
    const html = renderToStaticMarkup(
      boundary.render() as Parameters<typeof renderToStaticMarkup>[0],
    );
    assert.match(html, /Tactical War Room could not load/);
    assert.match(html, /Reload View/);
    assert.match(html, /Close Overlay/);
  });
});
