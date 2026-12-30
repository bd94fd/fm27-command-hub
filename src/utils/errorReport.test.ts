import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { measureWithGuardrail } from '../testUtils/timingGuardrail.ts';
import {
  buildErrorReport,
  buildOutboundErrorReport,
  clearLastErrorReport,
  copyErrorReport,
  formatErrorReport,
  getLastErrorReport,
  installGlobalErrorReporting,
  isClientErrorEndpointUnavailable,
  rememberLastErrorReport,
  resetErrorReportStateForTests,
  sendErrorReport,
} from './errorReport.ts';
import {
  isBenignResizeObserverError,
  RESIZE_OBSERVER_LOOP_ERROR_PATTERNS,
} from './resizeObserverNoise.ts';
import {
  normalizeErrorDetails,
  redactForLog,
  redactSensitiveText,
  SAFE_ERROR_CONTEXT_KEYS,
  sanitizeErrorContext,
  sanitizeErrorPath,
  sanitizeErrorText,
} from './errorRedaction.ts';
import {
  resetUsageSignalStateForTests,
  setUsageSignalsEnabled,
  trackSectionView,
  type UsageStorage,
} from './usageSignals.ts';

describe('error report redaction', () => {
  beforeEach(() => {
    clearLastErrorReport();
  });

  it('removes API keys, bearer tokens, emails, save names and blobs', () => {
    const raw = [
      'GEMINI_API_KEY=AIzaSyDummyKeyThatShouldNeverAppear123456',
      'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789',
      'contact manager@example.com',
      'failed while reading auto_save.fm',
      'player "John Smith" was missing',
      `/home/alice/saves/last_save.fm`,
      'payload ' + 'A'.repeat(240),
    ].join(' ');

    const redacted = redactSensitiveText(raw);

    assert.doesNotMatch(redacted, /AIzaSy/);
    assert.doesNotMatch(redacted, /abcdefghijklmnopqrstuvwxyz/);
    assert.doesNotMatch(redacted, /manager@example\.com/);
    assert.doesNotMatch(redacted, /auto_save\.fm/);
    assert.doesNotMatch(redacted, /John Smith/);
    assert.doesNotMatch(redacted, /\/home\/alice/);
    assert.match(redacted, /\[redacted/);
    assert.match(redacted, /<save-file>/);
  });

  it('R630: redacts ?share= query values and long base64url blobs with - and _ without over-redacting normal text', () => {
    const base64UrlShareToken =
      'eyJ2IjoyLCJtb2RlIjoiY2x1YiIsImNsdWIiOiJLVlZfWmVsemF0ZS1GQyJ9_abc-123';
    const longBase64UrlBlob = `-${'AbCdEf_0123-4567_89'.repeat(12)}-`;
    const normalStack =
      'TypeError: Cannot read properties of undefined\n    at decodeSharePayload (https://hub.example.com/assets/index-abc123_def.js:42:15)';
    const shortToken = 'short_token-value_12345';

    const raw = [
      `Failed opening https://hub.example.com/?share=${base64UrlShareToken}#top`,
      `Fallback https://hub.example.com/hub?tab=sync&share=${base64UrlShareToken}&mode=1`,
      `rawBlob=${longBase64UrlBlob}`,
      `identifier=${shortToken}`,
      normalStack,
    ].join('\n');

    const redacted = redactSensitiveText(raw);

    assert.doesNotMatch(redacted, new RegExp(base64UrlShareToken));
    assert.doesNotMatch(redacted, /AbCdEf_0123-4567_89/);
    assert.match(redacted, /\?share=\[redacted\]#top/);
    assert.match(redacted, /&share=\[redacted\]&mode=1/);
    assert.match(redacted, /rawBlob=\[redacted-blob\]/);
    assert.match(redacted, new RegExp(`identifier=${shortToken}`));
    assert.match(
      redacted,
      /at decodeSharePayload \(https:\/\/hub\.example\.com\/assets\/index-abc123_def\.js:42:15\)/,
    );
  });

  it('keeps only safe context fields and never copies player or staff payloads', () => {
    const report = buildErrorReport({
      error: new Error('GEMINI_API_KEY=secret-value failed for auto_save.fm'),
      scope: 'Staff',
      route: '/?tab=staff&player=John%20Smith',
      userAgent: 'UnitTest/1.0',
      context: {
        tab: 'Staff',
        stage: 'hydrate',
        status: 500,
        players: [{ name: 'John Smith', uid: 1 }],
        staff: [{ name: 'Jane Coach' }],
        playerName: 'John Smith',
        apiKey: 'secret-value',
        saveFileName: 'auto_save.fm',
        nested: { secret: 'nope' },
      },
    });

    assert.deepEqual(Object.keys(report.context).sort(), ['stage', 'status', 'tab']);
    assert.equal(report.route, '/');
    assert.equal(report.error.message.includes('secret-value'), false);
    assert.equal(report.error.message.includes('auto_save.fm'), false);
    assert.equal(JSON.stringify(report).includes('John Smith'), false);
    assert.equal(JSON.stringify(report).includes('secret-value'), false);
  });

  it('attaches the current section to an error report when no tab was given', () => {
    resetUsageSignalStateForTests();
    trackSectionView('matches');
    try {
      const report = buildErrorReport({
        error: new Error('boom'),
        scope: 'window.error',
        context: { stage: 'render' },
      });
      assert.deepEqual(report.context, { stage: 'render', tab: 'matches' });
    } finally {
      resetUsageSignalStateForTests();
    }
  });

  it('formats a report that states what was excluded', () => {
    const report = buildErrorReport({
      error: new Error('boom'),
      scope: 'Hub',
      context: { tab: 'Hub' },
    });
    const text = formatErrorReport(report);

    assert.match(text, /FM27 Command Hub error report/);
    assert.match(text, /tab: Hub/);
    assert.match(text, /excludes save files, player\/staff records/i);
  });

  it('remembers and clears the last report for the error boundary', () => {
    const report = buildErrorReport({ error: new Error('boom'), scope: 'Hub' });
    rememberLastErrorReport(report);
    assert.equal(getLastErrorReport()?.scope, 'Hub');
    clearLastErrorReport();
    assert.equal(getLastErrorReport(), null);
  });

  it('redacts structured log payloads and omits save-shaped keys', () => {
    const redacted = redactForLog({
      requestId: 'req-1',
      message: 'token=super-secret-token',
      body: { player: 'John Smith' },
      players: [{ name: 'John Smith' }],
      nested: { apiKey: 'secret', status: 500 },
    }) as Record<string, unknown>;

    assert.equal(redacted.requestId, 'req-1');
    assert.equal(redacted.body, '[omitted]');
    assert.equal(redacted.players, '[omitted]');
    assert.match(String(redacted.message), /\[redacted\]/);
    assert.equal((redacted.nested as Record<string, unknown>).apiKey, '[redacted]');
  });

  it('completes in linear time on large repeated punctuation inputs and preserves secret redaction', () => {
    const repeatedDots = 'a.'.repeat(30000);
    const tenXRepeatedDots = 'a.'.repeat(300000);
    const {
      result: { bounded, boundedTenX },
    } = measureWithGuardrail({
      label: 'linear-time redaction on repeated punctuation',
      budgetMs: 2000,
      run: () => ({
        bounded: redactSensitiveText(repeatedDots, 6000),
        boundedTenX: redactSensitiveText(tenXRepeatedDots, 6000),
      }),
    });

    assert.equal(bounded.length, 6000);
    assert.equal(
      boundedTenX,
      bounded,
      'Pre-redaction truncation must bound work identically regardless of trailing input size',
    );

    const payloadWithSecrets = [
      'a.'.repeat(500),
      'status=ok',
      'api_key="super-secret-double-quoted"',
      "private_key: 'super-secret-single-quoted'",
      'access.token=unquoted-secret-value',
      'Basic dXNlcjpwYXNzMTIzNA==',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturevalue123456',
      'support.user+fm@example.co.uk.',
      '/Users/bob/Documents/career.fm',
      'a.'.repeat(10000),
    ].join(' ');

    const { result: redacted } = measureWithGuardrail({
      label: 'linear-time redaction with secrets',
      budgetMs: 2000,
      run: () => redactSensitiveText(payloadWithSecrets, 6000),
    });
    assert.match(redacted, /status=ok/);
    assert.match(redacted, /api_key="\[redacted\]"/);
    assert.match(redacted, /private_key='\[redacted\]'/);
    assert.match(redacted, /access\.token=\[redacted\]/);
    assert.match(redacted, /Basic \[redacted\]/);
    assert.match(redacted, /\[redacted-jwt\]/);
    assert.match(redacted, /\[redacted-email\]\./);
    assert.doesNotMatch(redacted, /super-secret/);
    assert.doesNotMatch(redacted, /unquoted-secret-value/);
    assert.doesNotMatch(redacted, /dXNlcjpwYXNzMTIzNA==/);
    assert.doesNotMatch(redacted, /support\.user\+fm@example\.co\.uk/);
    assert.doesNotMatch(redacted, /\/Users\/bob/);
    assert.doesNotMatch(redacted, /career\.fm/);
  });

  it('redacts secrets near the truncation boundary and handles edge maxLength values', () => {
    const boundaryInput = `${'x'.repeat(190)} token=boundary-secret-value-123456`;
    const redacted = redactSensitiveText(boundaryInput, 205);

    assert.equal(redacted.length, 205);
    assert.doesNotMatch(redacted, /boundary-secret/);
    assert.match(redacted, /token=\[red/);

    assert.equal(redactSensitiveText('token=secret-value', 0), '');
    assert.equal(redactSensitiveText('token=secret-value', -10), '');
    assert.match(
      redactSensitiveText('token=secret-value', Number.POSITIVE_INFINITY),
      /token=\[redacted\]/,
    );

    // Exercise scanner edge cases: empty key before delimiter, trailing delimiter,
    // short value (< 4 chars), and unclosed quote.
    assert.equal(
      redactSensitiveText(':orphan token=abc token="unclosed token=', 400),
      ':orphan token=abc token="unclosed token=',
    );

    const adversarialDelimiters = 'token.'.repeat(5000) + 'token='.repeat(5000);
    const { result: adversarialRedacted } = measureWithGuardrail({
      label: 'linear-time redaction on adversarial delimiters',
      budgetMs: 2000,
      run: () => redactSensitiveText(adversarialDelimiters, 6000),
    });
    assert.equal(adversarialRedacted.length, 6000);
  });

  it('copies formatted error reports via the shared clipboard helper', async () => {
    const report = buildErrorReport({
      error: new Error('clipboard test'),
      scope: 'Hub',
      context: { tab: 'Hub' },
    });
    let copiedText = '';
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: async (text: string) => {
            copiedText = text;
          },
        },
      },
    });
    try {
      const ok = await copyErrorReport(report);
      assert.equal(ok, true);
      assert.equal(copiedText, formatErrorReport(report));
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'navigator', originalDescriptor);
      } else {
        delete (globalThis as Record<string, unknown>).navigator;
      }
    }
  });

  it('exposes the shared 18-key allow-list and sanitization helpers', () => {
    assert.equal(SAFE_ERROR_CONTEXT_KEYS.size, 18);
    assert.equal(sanitizeErrorText(12345), '');
    assert.equal(sanitizeErrorText('a'.repeat(50), 10).length, 10);
    assert.equal(sanitizeErrorPath('/squad?player=John#section', 200, ''), '/squad');
    assert.equal(sanitizeErrorPath('#only-hash', 200, ''), '');
    assert.equal(sanitizeErrorPath('?only-query', 240, '/'), '/');
    assert.equal(sanitizeErrorPath(undefined, 240, '/'), '/');
    assert.equal(sanitizeErrorPath('/segment-'.repeat(30), 200, '').length, 200);
    assert.equal(sanitizeErrorPath('/segment-'.repeat(35), 240, '/').length, 240);
  });

  it('normalizes non-Error throws and object throws with and without stacks', () => {
    const stringErr = normalizeErrorDetails('token=secret-token-value');
    assert.equal(stringErr.name, 'Error');
    assert.doesNotMatch(stringErr.message, /secret-token-value/);
    assert.equal(stringErr.stack, undefined);

    const emptyStringErr = normalizeErrorDetails('');
    assert.deepEqual(emptyStringErr, { name: 'Error', message: 'No error message.' });

    const numberErr = normalizeErrorDetails(42);
    assert.deepEqual(numberErr, {
      name: 'Error',
      message: 'A non-Error value was thrown. Payload omitted.',
    });

    const objectWithStack = normalizeErrorDetails({
      name: 'CustomError',
      message: 'failed on auto_save.fm',
      stack: 'CustomError: failed\n  at /home/alice/app.ts:10:2',
    });
    assert.equal(objectWithStack.name, 'CustomError');
    assert.match(objectWithStack.message, /<save-file>/);
    assert.match(objectWithStack.stack ?? '', /\/<user>\/app\.ts:10:2/);

    const objectWithoutStack = normalizeErrorDetails({
      name: 'PlainObjectError',
      message: 'plain failure',
    });
    assert.deepEqual(objectWithoutStack, {
      name: 'PlainObjectError',
      message: 'plain failure',
    });

    const emptyObject = normalizeErrorDetails({});
    assert.deepEqual(emptyObject, {
      name: 'Error',
      message: 'A non-Error value was thrown. Payload omitted.',
    });
  });

  it('returns an empty object for empty or invalid client contexts and strips route hashes', () => {
    assert.deepEqual(sanitizeErrorContext(null), {});
    assert.deepEqual(sanitizeErrorContext(undefined), {});
    assert.deepEqual(sanitizeErrorContext(['scope']), {});
    assert.deepEqual(
      sanitizeErrorContext({
        players: ['secret'],
        status: Number.NaN,
        durationMs: Number.POSITIVE_INFINITY,
      }),
      {},
    );
    assert.deepEqual(
      sanitizeErrorContext({
        status: 200,
        mode: null,
        component: true,
        stage: 'load',
      }),
      { status: 200, mode: null, component: true, stage: 'load' },
    );

    const report = buildErrorReport({
      error: { message: 'boom' },
      scope: 'Hub',
      route: '/tactics#corners?player=John',
      context: { players: [{ name: 'John Smith' }] },
    });
    assert.equal(report.route, '/tactics');
    assert.deepEqual(report.context, {});

    const emptyRouteReport = buildErrorReport({
      error: 99,
      scope: 'Hub',
      route: '#hash-only',
    });
    assert.equal(emptyRouteReport.route, '');
    assert.equal(emptyRouteReport.error.message, 'A non-Error value was thrown. Payload omitted.');
  });

  it('returns false when copying an error report fails or clipboard is unavailable', async () => {
    const report = buildErrorReport({
      error: new Error('clipboard failure test'),
      scope: 'Hub',
      context: { tab: 'Hub' },
    });
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          clipboard: {
            writeText: async () => {
              throw new Error('Permission denied');
            },
          },
        },
      });
      assert.equal(await copyErrorReport(report), false);

      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {},
      });
      assert.equal(await copyErrorReport(report), false);

      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: undefined,
      });
      assert.equal(await copyErrorReport(report), false);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'navigator', originalDescriptor);
      } else {
        delete (globalThis as Record<string, unknown>).navigator;
      }
    }
  });

  it('redacts structured export file names (.csv, .html, .htm, .rtf, .txt) and club names', () => {
    const raw = [
      'failed parsing squad_view.csv',
      'broken export from my-squad.html and old_export.htm',
      'corrupt table in tactic_notes.rtf and roster.txt',
      'club "KVV Zelzate" had invalid wages',
      "team 'Manchester United' failed check",
      'clubName="Wrexham AFC" club_name: Arsenal FC club=Liverpool',
    ].join(' | ');

    const redacted = redactSensitiveText(raw);

    assert.doesNotMatch(redacted, /squad_view\.csv/i);
    assert.doesNotMatch(redacted, /my-squad\.html/i);
    assert.doesNotMatch(redacted, /old_export\.htm/i);
    assert.doesNotMatch(redacted, /tactic_notes\.rtf/i);
    assert.doesNotMatch(redacted, /roster\.txt/i);
    assert.doesNotMatch(redacted, /KVV Zelzate/);
    assert.doesNotMatch(redacted, /Manchester United/);
    assert.doesNotMatch(redacted, /Wrexham AFC/);
    assert.doesNotMatch(redacted, /Arsenal FC/);
    assert.doesNotMatch(redacted, /Liverpool/);
    assert.match(redacted, /<export-file>/);
    assert.match(redacted, /club "<redacted>"/);
    assert.match(redacted, /team "<redacted>"/);
    assert.match(redacted, /clubName=<redacted>/);
    assert.match(redacted, /club_name=<redacted>/);
    assert.match(redacted, /club=<redacted>/);

    const logPayload = redactForLog({
      clubName: 'KVV Zelzate',
      club: 'Wrexham',
      stage: 'export_import',
    }) as Record<string, unknown>;
    assert.equal(logPayload.clubName, '[omitted]');
    assert.equal(logPayload.club, '[omitted]');
    assert.equal(logPayload.stage, 'export_import');
  });

  it('R383: gates sendErrorReport on usage signals, DNT/GPC, and inactive ?share= mode while preserving local report capture and copy', async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

    const values = new Map<string, string>();
    const storage: UsageStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    };
    const fetchCalls: string[] = [];
    let copiedText = '';
    const mockLocation = { pathname: '/hub', search: '' };

    try {
      Object.defineProperty(globalThis, 'localStorage', {
        value: storage,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          clipboard: {
            writeText: async (text: string) => {
              copiedText = text;
            },
          },
        },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          location: mockLocation,
          fetch: async (url: string) => {
            fetchCalls.push(String(url));
            return new Response('{}', { status: 200 });
          },
        },
        configurable: true,
        writable: true,
      });
      resetUsageSignalStateForTests();

      const report = buildErrorReport({ error: new Error('privacy gate test'), scope: 'Hub' });

      // 1. Usage signals disabled -> returns false with 0 fetch calls, local remember + copy still work
      setUsageSignalsEnabled(false);
      rememberLastErrorReport(report);
      assert.equal(await sendErrorReport(report), false);
      assert.equal(fetchCalls.length, 0);
      assert.equal(getLastErrorReport()?.scope, 'Hub');
      assert.equal(await copyErrorReport(report), true);
      assert.equal(copiedText, formatErrorReport(report));

      // 2. Browser GPC active -> returns false with 0 fetch calls even when preference is on
      setUsageSignalsEnabled(true);
      Object.defineProperty(globalThis, 'navigator', {
        value: { globalPrivacyControl: true },
        configurable: true,
        writable: true,
      });
      assert.equal(await sendErrorReport(report), false);
      assert.equal(fetchCalls.length, 0);

      // 3. Browser DNT active -> returns false with 0 fetch calls
      Object.defineProperty(globalThis, 'navigator', {
        value: { doNotTrack: '1' },
        configurable: true,
        writable: true,
      });
      assert.equal(await sendErrorReport(report), false);
      assert.equal(fetchCalls.length, 0);

      // 4. Active ?share= query param -> returns false with 0 fetch calls
      Object.defineProperty(globalThis, 'navigator', {
        value: {},
        configurable: true,
        writable: true,
      });
      mockLocation.search = '?share=validToken123';
      assert.equal(await sendErrorReport(report), false);
      assert.equal(fetchCalls.length, 0);

      // 5. Normal Hub session with usage signals on -> posts once to /api/fm27/client-error
      mockLocation.search = '';
      assert.equal(await sendErrorReport(report), true);
      assert.equal(fetchCalls.length, 1);
      assert.match(fetchCalls[0], /\/api\/fm27\/client-error$/);
    } finally {
      resetUsageSignalStateForTests();
      clearLastErrorReport();
      if (originalWindow) {
        Object.defineProperty(globalThis, 'window', originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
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
    }
  });

  it('R436: identifies benign ResizeObserver loop warnings across string, Error, and object forms', () => {
    assert.equal(RESIZE_OBSERVER_LOOP_ERROR_PATTERNS.length, 2);
    assert.equal(
      isBenignResizeObserverError('ResizeObserver loop completed with undelivered notifications.'),
      true,
    );
    assert.equal(
      isBenignResizeObserverError(new Error('ResizeObserver loop limit exceeded')),
      true,
    );
    assert.equal(
      isBenignResizeObserverError({
        message: 'ResizeObserver loop completed with undelivered notifications',
      }),
      true,
    );
    assert.equal(
      isBenignResizeObserverError(new Error('TypeError: cannot read properties')),
      false,
    );
    assert.equal(isBenignResizeObserverError(''), false);
    assert.equal(isBenignResizeObserverError(null), false);
    assert.equal(isBenignResizeObserverError({ message: 123 }), false);
  });

  it('R436: installGlobalErrorReporting ignores benign ResizeObserver loop warnings while reporting real errors', async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const originalWarn = console.warn;

    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const fetchCalls: string[] = [];
    const warnings: unknown[][] = [];
    const values = new Map<string, string>();
    const storage: UsageStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    };

    try {
      console.warn = (...args: unknown[]) => {
        warnings.push(args);
      };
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
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          location: { pathname: '/squad', search: '' },
          fetch: async (url: string) => {
            fetchCalls.push(String(url));
            return new Response('{}', { status: 200 });
          },
          addEventListener: (type: string, fn: (event: unknown) => void) => {
            const set = listeners.get(type) ?? new Set();
            set.add(fn);
            listeners.set(type, set);
          },
          removeEventListener: (type: string, fn: (event: unknown) => void) => {
            listeners.get(type)?.delete(fn);
          },
        },
        configurable: true,
        writable: true,
      });
      resetUsageSignalStateForTests();
      clearLastErrorReport();

      const uninstall = installGlobalErrorReporting();
      const emitError = (event: { error?: unknown; message?: string }) => {
        for (const fn of listeners.get('error') ?? []) fn(event);
      };

      // Benign ResizeObserver loop warnings must not warn, remember, or send reports
      emitError({
        error: null,
        message: 'ResizeObserver loop completed with undelivered notifications.',
      });
      emitError({
        error: new Error('ResizeObserver loop limit exceeded'),
        message: 'ResizeObserver loop limit exceeded',
      });
      assert.equal(warnings.length, 0);
      assert.equal(getLastErrorReport(), null);
      assert.equal(fetchCalls.length, 0);

      // Real runtime errors still warn, remember, and POST to /api/fm27/client-error
      emitError({ error: new Error('Real squad table crash'), message: 'Real squad table crash' });
      assert.equal(warnings.length, 1);
      assert.equal(getLastErrorReport()?.error.message, 'Real squad table crash');
      assert.equal(fetchCalls.length, 1);
      assert.match(fetchCalls[0], /\/api\/fm27\/client-error$/);

      uninstall();
    } finally {
      console.warn = originalWarn;
      resetUsageSignalStateForTests();
      clearLastErrorReport();
      if (originalWindow) {
        Object.defineProperty(globalThis, 'window', originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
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
    }
  });

  it('R496: trips a session-scoped 404 circuit-breaker on /api/fm27/client-error while keeping local error reporting working', async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

    let fetchCalls = 0;
    const values = new Map<string, string>();
    const storage: UsageStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    };

    try {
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
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          location: { pathname: '/', search: '' },
          fetch: async () => {
            fetchCalls += 1;
            return new Response('Not Found', { status: 404 });
          },
        },
        configurable: true,
        writable: true,
      });
      resetUsageSignalStateForTests();
      resetErrorReportStateForTests();

      assert.equal(isClientErrorEndpointUnavailable(), false);
      const report1 = buildErrorReport({
        error: new Error('first static host error'),
        scope: 'Hub',
      });
      rememberLastErrorReport(report1);
      assert.equal(await sendErrorReport(report1), false);
      assert.equal(fetchCalls, 1);
      assert.equal(isClientErrorEndpointUnavailable(), true);

      // Subsequent error reports short-circuit without calling fetch again, while local report still works
      const report2 = buildErrorReport({
        error: new Error('second static host error'),
        scope: 'Squad',
      });
      rememberLastErrorReport(report2);
      assert.equal(await sendErrorReport(report2), false);
      assert.equal(fetchCalls, 1);
      assert.equal(getLastErrorReport()?.error.message, 'second static host error');
    } finally {
      resetUsageSignalStateForTests();
      resetErrorReportStateForTests();
      if (originalWindow) {
        Object.defineProperty(globalThis, 'window', originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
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
    }
  });

  it('R504: strips userAgent and client createdAtIso from automatic sendErrorReport payloads while preserving them for local copyErrorReport', async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

    const values = new Map<string, string>();
    const storage: UsageStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    };
    const postedBodies: Array<Record<string, unknown>> = [];
    let copiedText = '';

    try {
      Object.defineProperty(globalThis, 'localStorage', {
        value: storage,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          userAgent: 'Mozilla/5.0 UnitTestBrowser/27.2',
          clipboard: {
            writeText: async (text: string) => {
              copiedText = text;
            },
          },
        },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          location: { pathname: '/tactics', search: '' },
          fetch: async (_url: string, init?: RequestInit) => {
            postedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
            return new Response('{}', { status: 202 });
          },
        },
        configurable: true,
        writable: true,
      });
      resetUsageSignalStateForTests();
      resetErrorReportStateForTests();

      const report = buildErrorReport({
        error: new Error('tactic pitch crash'),
        scope: 'Tactics',
        context: { stage: 'render' },
      });
      assert.equal(report.userAgent, 'Mozilla/5.0 UnitTestBrowser/27.2');
      assert.match(report.createdAtIso, /^\d{4}-\d{2}-\d{2}T/);

      const outbound = buildOutboundErrorReport(report);
      assert.equal('userAgent' in outbound, false);
      assert.equal('createdAtIso' in outbound, false);
      assert.equal(outbound.scope, 'Tactics');
      assert.equal(outbound.route, '/tactics');

      assert.equal(await sendErrorReport(report), true);
      assert.equal(postedBodies.length, 1);
      const sentReport = postedBodies[0].report as Record<string, unknown>;
      assert.equal('userAgent' in sentReport, false);
      assert.equal('createdAtIso' in sentReport, false);
      assert.equal(sentReport.scope, 'Tactics');
      assert.equal(sentReport.route, '/tactics');

      // Local report and manual copy retain createdAtIso and userAgent even after sendErrorReport
      rememberLastErrorReport(report);
      assert.equal(getLastErrorReport()?.userAgent, 'Mozilla/5.0 UnitTestBrowser/27.2');
      assert.equal(getLastErrorReport()?.createdAtIso, report.createdAtIso);
      assert.equal(await copyErrorReport(report), true);
      assert.match(copiedText, /Created: \d{4}-\d{2}-\d{2}T/);
      assert.match(copiedText, /Browser: Mozilla\/5\.0 UnitTestBrowser\/27\.2/);
    } finally {
      resetUsageSignalStateForTests();
      resetErrorReportStateForTests();
      if (originalWindow) {
        Object.defineProperty(globalThis, 'window', originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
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
    }
  });

  it('R835: closes JSON secret, spaced filename, Windows user path, and entity key-value redaction bypasses in linear time without over-redacting safe fields', () => {
    const bypassPayload = [
      '{"api_key": "json-secret-key-1234", "token": "Bearer space separated \\"quoted\\" secret"}',
      "{'private_key': 'single quoted secret value'}",
      'Failed reading "KVV Zelzate 3.10.27.fm" and \'First Team Squad 2027.csv\'',
      'Windows single C:\\Users\\Alice\\Documents\\KVV Zelzate 3.10.27.fm',
      '{"path": "C:\\\\Users\\\\Bob\\\\Documents\\\\Squad View 2027.html"}',
      'Forward slash C:/Users/Charlie/Exports/Club Report 2027.txt',
      '{"club_name": "KVV Zelzate", "teamName": "Arsenal FC", "player_name": "John Smith", "manager": "Pep Guardiola", "staff-name": "Jane Coach"}',
      'player=Erling Haaland manager_name: Mikel Arteta staffName="Carlos Cuesta" team_name=Liverpool FC',
      'Safe fields: playerCount=25 "teamId": 42 club_id=10 staff_count=14 normal prose stays readable',
    ].join('\n');

    const redacted = redactSensitiveText(bypassPayload, 4000);

    assert.doesNotMatch(redacted, /json-secret-key-1234/);
    assert.doesNotMatch(redacted, /space separated/);
    assert.doesNotMatch(redacted, /single quoted secret value/);
    assert.doesNotMatch(redacted, /KVV Zelzate/);
    assert.doesNotMatch(redacted, /First Team Squad 2027\.csv/);
    assert.doesNotMatch(redacted, /Squad View 2027\.html/);
    assert.doesNotMatch(redacted, /Club Report 2027\.txt/);
    assert.doesNotMatch(redacted, /\\Alice\\/);
    assert.doesNotMatch(redacted, /\\\\Bob\\\\/);
    assert.doesNotMatch(redacted, /\/Charlie\//);
    assert.doesNotMatch(redacted, /Arsenal FC/);
    assert.doesNotMatch(redacted, /John Smith/);
    assert.doesNotMatch(redacted, /Pep Guardiola/);
    assert.doesNotMatch(redacted, /Jane Coach/);
    assert.doesNotMatch(redacted, /Erling Haaland/);
    assert.doesNotMatch(redacted, /Mikel Arteta/);
    assert.doesNotMatch(redacted, /Carlos Cuesta/);
    assert.doesNotMatch(redacted, /Liverpool FC/);

    assert.match(redacted, /"api_key":"\[redacted\]"/);
    assert.match(redacted, /"token":"\[redacted\]"/);
    assert.match(redacted, /'private_key':'\[redacted\]'/);
    assert.match(redacted, /"<save-file>"/);
    assert.match(redacted, /'<export-file>'/);
    assert.match(redacted, /C:\\<user>\\Documents\\<save-file>/);
    assert.match(redacted, /C:\\\\<user>\\\\Documents\\\\<export-file>/);
    assert.match(redacted, /C:\/<user>\/Exports\/<export-file>/);
    assert.match(redacted, /"club_name":"<redacted>"/);
    assert.match(redacted, /"teamName":"<redacted>"/);
    assert.match(redacted, /"player_name":"<redacted>"/);
    assert.match(redacted, /"manager":"<redacted>"/);
    assert.match(redacted, /"staff-name":"<redacted>"/);

    // Safe telemetry fields and non-matching prose must remain intact
    assert.match(redacted, /playerCount=25/);
    assert.match(redacted, /"teamId": 42/);
    assert.match(redacted, /club_id=10/);
    assert.match(redacted, /staff_count=14/);
    assert.match(redacted, /normal prose stays readable/);

    // Unclosed quoted secrets with spaces or newlines remain unchanged in linear time
    assert.equal(
      redactSensitiveText('token="unclosed value with spaces\nnext=ok', 400),
      'token="unclosed value with spaces\nnext=ok',
    );
    assert.equal(
      redactSensitiveText(`"token": "${'a '.repeat(400)}still-unclosed`, 2000),
      `"token": "${'a '.repeat(400)}still-unclosed`,
    );

    const adversarialQuoted =
      '"api_key": "' + 'word '.repeat(2000) + ' "file name '.repeat(500) + '"';
    const { result: adversarialOut } = measureWithGuardrail({
      label: 'R835 linear-time quoted secret and filename redaction',
      budgetMs: 2000,
      run: () => redactSensitiveText(adversarialQuoted, 4000),
    });
    assert.equal(adversarialOut.length, 4000);
  });

  it('R835: installGlobalErrorReporting skips loadTelemetry during ?share= sessions while keeping rememberLastErrorReport intact', async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const originalWarn = console.warn;

    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const values = new Map<string, string>();
    const storage: UsageStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    };
    const mockLocation = { pathname: '/', search: '?share=readonly_token_r835' };
    let loadTelemetryCalls = 0;
    let captureExceptionCalls = 0;
    let fetchCalls = 0;

    try {
      console.warn = () => {};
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
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          location: mockLocation,
          fetch: async () => {
            fetchCalls += 1;
            return new Response('{}', { status: 200 });
          },
          addEventListener: (type: string, fn: (event: unknown) => void) => {
            const set = listeners.get(type) ?? new Set();
            set.add(fn);
            listeners.set(type, set);
          },
          removeEventListener: (type: string, fn: (event: unknown) => void) => {
            listeners.get(type)?.delete(fn);
          },
        },
        configurable: true,
        writable: true,
      });
      resetUsageSignalStateForTests();
      resetErrorReportStateForTests();

      const uninstall = installGlobalErrorReporting({
        loadTelemetry: async () => {
          loadTelemetryCalls += 1;
          return {
            captureException: () => {
              captureExceptionCalls += 1;
            },
          };
        },
      });

      for (const fn of listeners.get('error') ?? []) {
        fn({ error: new Error('share view local crash'), message: 'share view local crash' });
      }
      await Promise.resolve();

      // Local report is still remembered for manual copy, but zero network or telemetry module loads occur
      assert.equal(getLastErrorReport()?.error.message, 'share view local crash');
      assert.equal(loadTelemetryCalls, 0);
      assert.equal(captureExceptionCalls, 0);
      assert.equal(fetchCalls, 0);

      // Leaving ?share= mode allows subsequent errors to load telemetry normally
      mockLocation.search = '';
      for (const fn of listeners.get('error') ?? []) {
        fn({ error: new Error('normal hub crash'), message: 'normal hub crash' });
      }
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(loadTelemetryCalls, 1);
      assert.equal(captureExceptionCalls, 1);
      assert.equal(fetchCalls, 1);

      uninstall();
    } finally {
      console.warn = originalWarn;
      resetUsageSignalStateForTests();
      resetErrorReportStateForTests();
      if (originalWindow) {
        Object.defineProperty(globalThis, 'window', originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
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
    }
  });

  it('R847: redacts set-piece routine and pack filenames (.fmf, .acspr, .dcspr, .afkspr, .dfkspr, .tispr) across bare, quoted, path-prefixed, and uppercase forms', () => {
    const raw = [
      'export failed for kvv-zelzate-set-pieces-pack.fmf',
      'quoted "KVV Zelzate Attacking Corners.acspr" and \'KVV Zelzate Defending Corners.dcspr\'',
      'path /Users/alice/Downloads/Wrexham AFC Free Kick.afkspr and C:\\Users\\bob\\Arsenal Def FK.DFKSPR',
      'throw-in routine liverpool_long_throw.tispr and PACK_FINAL.FMF',
    ].join('\n');

    const redacted = redactSensitiveText(raw);

    assert.doesNotMatch(
      redacted,
      /kvv-zelzate|KVV Zelzate|Wrexham AFC|Arsenal Def FK|liverpool_long_throw|PACK_FINAL|\.(?:fmf|acspr|dcspr|afkspr|dfkspr|tispr)\b/i,
    );
    assert.match(redacted, /export failed for <export-file>/);
    assert.match(redacted, /quoted "<export-file>" and '<export-file>'/);
    assert.match(redacted, /\/<user>\/Downloads\/<export-file>/);
    assert.match(redacted, /C:\\<user>\\<export-file>/);
    assert.match(redacted, /throw-in routine <export-file> and <export-file>/);
  });

  it('redacts .json backup filenames and image filenames (.png, .jpg, .jpeg, .webp, .gif, .heic) across quoted, path-prefixed, bare, and uppercase forms', () => {
    const raw = [
      'backup restore failed for kvv-zelzate-backup-2026.json',
      'quoted "KVV Zelzate Season 3 Backup.json" and \'Wrexham AFC Save Backup.JSON\'',
      'paths /Users/alice/Downloads/My Club Backup.json and C:\\Users\\bob\\Arsenal Squad 2026.PNG',
      'images squad_screenshot.png, tactics-board.jpg, scouting.jpeg, shortlist.webp, goal_clip.gif, mobile_capture.HEIC',
      'quoted images "KVV Zelzate Match Report.png" and \'Wrexham Tactics Screen.jpeg\'',
      'path images /Users/alice/Pictures/Club Finances Overview.webp and C:\\Users\\bob\\Desktop\\Player Profile.heic',
    ].join('\n');

    const redacted = redactSensitiveText(raw);

    assert.doesNotMatch(
      redacted,
      /kvv-zelzate|KVV Zelzate|Wrexham AFC|Wrexham Tactics|My Club Backup|Arsenal Squad|squad_screenshot|tactics-board|scouting\.jpeg|shortlist\.webp|goal_clip|mobile_capture|Club Finances|Player Profile|\.(?:json|png|jpg|jpeg|webp|gif|heic)\b/i,
    );
    assert.match(redacted, /backup restore failed for <backup-file>/);
    assert.match(redacted, /quoted "<backup-file>" and '<backup-file>'/);
    assert.match(redacted, /\/<user>\/Downloads\/<backup-file>/);
    assert.match(redacted, /C:\\<user>\\<image-file>/);
    assert.match(
      redacted,
      /images <image-file>, <image-file>, <image-file>, <image-file>, <image-file>, <image-file>/,
    );
    assert.match(redacted, /quoted images "<image-file>" and '<image-file>'/);
    assert.match(redacted, /\/<user>\/Pictures\/<image-file>/);
    assert.match(redacted, /C:\\<user>\\Desktop\\<image-file>/);

    // Ensure repeated punctuation near image/json extensions stays linear-time
    const adversarial = `${'a.'.repeat(5000)}club_backup.json ${'b '.repeat(2000)}screenshot.png`;
    const { result: adversarialRedacted } = measureWithGuardrail({
      label: 'linear-time redaction for json and image filenames',
      budgetMs: 2000,
      run: () => redactSensitiveText(adversarial, 6000),
    });
    assert.ok(adversarialRedacted.length <= 6000);
  });

  it('installGlobalErrorReporting emits enum-only client_runtime_error_captured respecting 5s dedup, opt-out, and ?share= gates', async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const originalWarn = console.warn;

    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const values = new Map<string, string>();
    const storage: UsageStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    };
    const mockLocation = { pathname: '/squad', search: '' };
    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ error: unknown; context?: unknown }> = [];

    try {
      console.warn = () => {};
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
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          location: mockLocation,
          fetch: async () => new Response('{}', { status: 200 }),
          addEventListener: (type: string, fn: (event: unknown) => void) => {
            const set = listeners.get(type) ?? new Set();
            set.add(fn);
            listeners.set(type, set);
          },
          removeEventListener: (type: string, fn: (event: unknown) => void) => {
            listeners.get(type)?.delete(fn);
          },
        },
        configurable: true,
        writable: true,
      });
      resetUsageSignalStateForTests();
      resetErrorReportStateForTests();
      trackSectionView('squad');

      const { classifyClientErrorKind } = await import('./telemetry.ts');
      const uninstall = installGlobalErrorReporting({
        loadTelemetry: async () => ({
          captureException: (error, context) => {
            capturedExceptions.push({ error, context });
          },
          captureEvent: (event, properties) => {
            capturedEvents.push({
              event,
              properties: properties as Record<string, unknown> | undefined,
            });
          },
          classifyClientErrorKind,
        }),
      });

      // 1. Chunk load error via unhandledrejection + duplicate within 5s window -> collapsed to 1
      const chunkErr = new TypeError(
        'Failed to fetch dynamically imported module: https://hub.example.com/assets/shared-lazy-player-analytics-CHefXCmT.js',
      );
      for (const fn of listeners.get('unhandledrejection') ?? []) {
        fn({ reason: chunkErr });
        fn({ reason: chunkErr });
      }
      // 2. Runtime error via window.error
      for (const fn of listeners.get('error') ?? []) {
        fn({
          error: new Error('Uncaught table render error'),
          message: 'Uncaught table render error',
        });
      }
      await Promise.resolve();
      await Promise.resolve();

      assert.equal(capturedExceptions.length, 2);
      assert.equal(capturedEvents.length, 2);
      assert.deepEqual(capturedEvents[0], {
        event: 'client_runtime_error_captured',
        properties: {
          error_kind: 'chunk_load_error',
          source: 'unhandled_rejection',
          section: 'squad',
        },
      });
      assert.deepEqual(capturedEvents[1], {
        event: 'client_runtime_error_captured',
        properties: {
          error_kind: 'runtime_error',
          source: 'window_error',
          section: 'squad',
        },
      });

      // 3. Opt-out blocks telemetry
      setUsageSignalsEnabled(false);
      for (const fn of listeners.get('error') ?? []) {
        fn({ error: new Error('Opted out runtime error'), message: 'Opted out runtime error' });
      }
      await Promise.resolve();
      assert.equal(capturedEvents.length, 2);

      // 4. ?share= mode blocks telemetry
      setUsageSignalsEnabled(true);
      mockLocation.search = '?share=readonlyToken';
      for (const fn of listeners.get('error') ?? []) {
        fn({ error: new Error('Share mode runtime error'), message: 'Share mode runtime error' });
      }
      await Promise.resolve();
      assert.equal(capturedEvents.length, 2);

      uninstall();
    } finally {
      console.warn = originalWarn;
      resetUsageSignalStateForTests();
      resetErrorReportStateForTests();
      if (originalWindow) {
        Object.defineProperty(globalThis, 'window', originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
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
    }
  });
});
