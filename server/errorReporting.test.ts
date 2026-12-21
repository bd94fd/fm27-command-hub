import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClientErrorEvent,
  buildServerErrorEvent,
  getServerSentryRuntime,
  logServerError,
  setServerSentryRuntime,
} from './errorReporting.ts';
import type { ServerSentryCaptureContext } from './sentryObservability.ts';

describe('server error reporting', () => {
  it('builds a structured server event without request bodies or save data', () => {
    const event = buildServerErrorEvent({
      requestId: 'req-server-1',
      method: 'POST',
      path: '/api/fm27/tactical-chat?apiKey=should-not-leak',
      status: 500,
      durationMs: 12.6,
      error: new Error(
        'GEMINI_API_KEY=AIzaSyDummyKeyThatShouldNeverAppear123456 failed for auto_save.fm',
      ),
      context: {
        body: { liveAppContext: 'player data' },
        players: [{ name: 'John Smith' }],
        stage: 'hydrate',
      },
    });

    assert.equal(event.type, 'server');
    assert.equal(event.requestId, 'req-server-1');
    assert.equal(event.path, '/api/fm27/tactical-chat');
    assert.equal(event.status, 500);
    assert.equal(event.durationMs, 13);
    assert.doesNotMatch(event.error.message, /AIzaSy/);
    assert.doesNotMatch(event.error.message, /auto_save\.fm/);
    assert.match(event.error.message, /\[redacted\]/);
    assert.equal(event.context?.body, '[omitted]');
    assert.equal(event.context?.players, '[omitted]');
    assert.equal(event.context?.stage, 'hydrate');
  });

  it('re-redacts client reports and keeps only safe context fields', () => {
    const event = buildClientErrorEvent(
      {
        reportVersion: 1,
        createdAtIso: '2026-11-25T10:00:00.000Z',
        app: { name: 'fm27-command-hub', version: '1.0.0' },
        scope: 'window.error',
        route: '/staff?player=John%20Smith',
        userAgent: 'UnitTest/1.0',
        error: {
          name: 'Error',
          message: 'token=super-secret-token player "John Smith" auto_save.fm',
        },
        context: {
          stage: 'hydrate',
          status: 500,
          players: [{ name: 'John Smith' }],
          payload: 'full save contents',
          apiKey: 'secret',
        },
      },
      { requestId: 'req-client-1', method: 'POST', path: '/api/fm27/client-error' },
    );

    assert.equal(event.type, 'client');
    assert.equal(event.requestId, 'req-client-1');
    assert.equal(event.appVersion, '1.0.0');
    assert.equal(event.scope, 'window.error');
    assert.equal(event.route, '/staff');
    assert.equal('userAgent' in event, false);
    assert.notEqual(event.createdAtIso, '2026-11-25T10:00:00.000Z');
    assert.match(event.createdAtIso, /^\d{4}-\d{2}-\d{2}T/);
    assert.doesNotMatch(event.error.message, /super-secret-token/);
    assert.doesNotMatch(event.error.message, /John Smith/);
    assert.doesNotMatch(event.error.message, /auto_save\.fm/);
    assert.equal(event.context?.players, undefined);
    assert.equal(event.context?.payload, undefined);
    assert.equal(event.context?.apiKey, undefined);
    assert.equal(event.context?.stage, 'hydrate');
    assert.equal(event.context?.status, 500);
  });

  it('omits a non-object client report instead of echoing it', () => {
    const event = buildClientErrorEvent('GEMINI_API_KEY=secret', {
      requestId: 'req-client-2',
    });
    assert.equal(event.error.message, 'A non-Error value was thrown. Payload omitted.');
    assert.equal(JSON.stringify(event).includes('secret'), false);
    assert.equal(event.route, '/');
    assert.equal(event.context, undefined);
  });

  it('handles non-Error and object throws with and without stacks on server events', () => {
    const stringEvent = buildServerErrorEvent({
      requestId: 'req-server-str',
      path: '/api/fm27/tactical-chat#frag?token=abc',
      error: 'Bearer super-secret-token-value',
    });
    assert.equal(stringEvent.path, '/api/fm27/tactical-chat');
    assert.equal(stringEvent.error.name, 'Error');
    assert.doesNotMatch(stringEvent.error.message, /super-secret-token-value/);
    assert.equal(stringEvent.error.stack, undefined);

    const objectWithStack = buildServerErrorEvent({
      requestId: 'req-server-obj-stack',
      path: '#only-hash',
      error: {
        name: 'DecodeError',
        message: 'failed on auto_save.fm',
        stack: 'DecodeError: boom\n  at /Users/bob/server.ts:42:1',
      },
    });
    assert.equal(objectWithStack.path, '/');
    assert.equal(objectWithStack.error.name, 'DecodeError');
    assert.match(objectWithStack.error.message, /<save-file>/);
    assert.match(objectWithStack.error.stack ?? '', /\/<user>\/server\.ts:42:1/);

    const objectWithoutStack = buildServerErrorEvent({
      requestId: 'req-server-obj-nostack',
      error: { name: 'SoftError', message: 'no stack here' },
    });
    assert.equal(objectWithoutStack.path, '/');
    assert.deepEqual(objectWithoutStack.error, {
      name: 'SoftError',
      message: 'no stack here',
    });
  });

  it('omits client context when empty or invalid and strips hash fragments from routes', () => {
    const unsafeContextEvent = buildClientErrorEvent(
      {
        scope: 'Transfers',
        route: '/transfers#shortlist?player=John',
        error: { name: 'TypeError', message: 'bad payload' },
        context: {
          players: [{ name: 'John Smith' }],
          apiKey: 'secret',
        },
      },
      { requestId: 'req-client-3', path: '/api/fm27/client-error#debug' },
    );

    assert.equal(unsafeContextEvent.path, '/api/fm27/client-error');
    assert.equal(unsafeContextEvent.route, '/transfers');
    assert.equal(unsafeContextEvent.context, undefined);

    const invalidContextEvent = buildClientErrorEvent(
      {
        scope: 'Hub',
        route: '?tab=hub',
        error: 123,
        context: ['not-an-object'],
      },
      { requestId: 'req-client-4' },
    );
    assert.equal(invalidContextEvent.route, '/');
    assert.equal(invalidContextEvent.context, undefined);
    assert.equal(
      invalidContextEvent.error.message,
      'A non-Error value was thrown. Payload omitted.',
    );
  });

  afterEach(() => {
    setServerSentryRuntime(null);
  });

  it('forwards server 5xx events from logServerError to active ServerSentryRuntime with allowlisted tags only', () => {
    const captured: Array<{ error: unknown; context?: ServerSentryCaptureContext }> = [];
    const runtime = {
      enabled: true,
      captureException: (error: unknown, context?: ServerSentryCaptureContext) => {
        captured.push({ error, context });
      },
    };
    setServerSentryRuntime(runtime);
    assert.equal(getServerSentryRuntime(), runtime);

    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      const event = buildServerErrorEvent({
        requestId: 'req-503',
        method: 'POST',
        path: '/api/fm27/tactical-chat?token=secret-value',
        status: 503,
        error: new Error(
          'Upstream failure on auto_save.fm with GEMINI_API_KEY=AIzaSySecret123456789012345',
        ),
        context: {
          scope: 'fm27Routes',
          stage: 'gemini_call',
          jobId: 'job-99',
          players: [{ name: 'John Smith' }],
        },
      });
      logServerError(event);

      assert.equal(captured.length, 1);
      assert.ok(captured[0].error instanceof Error);
      assert.doesNotMatch((captured[0].error as Error).message, /auto_save\.fm|AIzaSySecret/);
      assert.deepEqual(captured[0].context, {
        tags: {
          requestId: 'req-503',
          route: '/api/fm27/tactical-chat',
          method: 'POST',
          status: '503',
          scope: 'fm27Routes',
        },
      });
    } finally {
      console.error = originalConsoleError;
    }
  });

  it('skips Sentry forwarding for client events, 4xx responses, missing status, skipSentry, and disabled runtimes', () => {
    const captured: unknown[] = [];
    const enabledRuntime = {
      enabled: true,
      captureException: (error: unknown) => {
        captured.push(error);
      },
    };
    setServerSentryRuntime(enabledRuntime);

    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      logServerError(
        buildClientErrorEvent(
          { scope: 'Hub', route: '/hub', error: { name: 'Error', message: 'client crash' } },
          { requestId: 'req-client-skip' },
        ),
      );
      logServerError(
        buildServerErrorEvent({
          requestId: 'req-429',
          method: 'POST',
          path: '/api/fm27/tactical-chat',
          status: 429,
          error: new Error('rate limited'),
        }),
      );
      logServerError(
        buildServerErrorEvent({
          requestId: 'req-no-status',
          method: 'POST',
          path: '/api/fm27/tactical-chat',
          error: new Error('no status'),
        }),
      );
      logServerError(
        buildServerErrorEvent({
          requestId: 'req-dedup',
          method: 'POST',
          path: '/api/fm27/boom',
          status: 500,
          error: new Error('already captured'),
        }),
        { skipSentry: true },
      );
      logServerError(
        buildServerErrorEvent({
          requestId: 'req-disabled',
          method: 'POST',
          path: '/api/fm27/boom',
          status: 500,
          error: new Error('disabled runtime'),
        }),
        {
          sentryRuntime: {
            enabled: false,
            captureException: (error: unknown) => {
              captured.push(error);
            },
          },
        },
      );

      assert.equal(captured.length, 0);

      // Never throws if captureException itself throws
      assert.doesNotThrow(() =>
        logServerError(
          buildServerErrorEvent({
            requestId: 'req-throw',
            method: 'POST',
            path: '/api/fm27/boom',
            status: 500,
            error: new Error('boom'),
          }),
          {
            sentryRuntime: {
              enabled: true,
              captureException: () => {
                throw new Error('sentry down');
              },
            },
          },
        ),
      );
    } finally {
      console.error = originalConsoleError;
    }
  });

  it('R674: captures explicitly flagged upstream HTTP 429 quota failures in Sentry while keeping 400 and 404 excluded', () => {
    const captured: Array<{ error: unknown; context?: ServerSentryCaptureContext }> = [];
    const runtime = {
      enabled: true,
      captureException: (error: unknown, context?: ServerSentryCaptureContext) => {
        captured.push({ error, context });
      },
    };
    setServerSentryRuntime(runtime);

    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      // Flagged upstream Gemini 429 quota failure -> captured with status: '429'
      logServerError(
        buildServerErrorEvent({
          requestId: 'req-gemini-429',
          method: 'POST',
          path: '/api/fm27/tactical-chat',
          status: 429,
          error: new Error('Gemini daily quota exceeded'),
          context: { scope: 'fm27Routes' },
        }),
        { captureUpstreamQuota429: true },
      );

      // Generic 400 and 404 remain excluded even if captureUpstreamQuota429 is passed
      logServerError(
        buildServerErrorEvent({
          requestId: 'req-400',
          method: 'POST',
          path: '/api/fm27/tactical-chat',
          status: 400,
          error: new Error('Bad request'),
          context: { scope: 'fm27Routes' },
        }),
        { captureUpstreamQuota429: true },
      );
      logServerError(
        buildServerErrorEvent({
          requestId: 'req-404',
          method: 'POST',
          path: '/api/fm27/unknown',
          status: 404,
          error: new Error('Not found'),
          context: { scope: 'fm27Routes' },
        }),
        { captureUpstreamQuota429: true },
      );

      assert.equal(captured.length, 1);
      assert.deepEqual(captured[0].context, {
        tags: {
          requestId: 'req-gemini-429',
          route: '/api/fm27/tactical-chat',
          method: 'POST',
          status: '429',
          scope: 'fm27Routes',
        },
      });
    } finally {
      console.error = originalConsoleError;
    }
  });
});
