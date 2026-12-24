import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  assertRequiredServerTelemetry,
  collectStartupTelemetryWarnings,
  createApiErrorMiddleware,
  createApp,
  logStartupTelemetryWarnings,
  startServer,
  type ApiErrorLike,
} from '../server.ts';
import { loadServerConfig } from './config.ts';
import { setServerSentryRuntime } from './errorReporting.ts';
import { GeminiService } from './geminiService.ts';
import type { ServerSentryCaptureContext, ServerSentryRuntime } from './sentryObservability.ts';

async function listenOnEphemeralPort(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port for serverEntry test');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function createTempDistDir(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm27-server-entry-dist-'));
  fs.mkdirSync(path.join(tmpDir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, 'index.html'),
    '<!doctype html><html><body>FM27 Test SPA Shell</body></html>',
    'utf8',
  );
  fs.writeFileSync(
    path.join(tmpDir, 'assets', 'index-abc123.js'),
    'console.log("fm27-asset");\n',
    'utf8',
  );
  fs.writeFileSync(path.join(tmpDir, 'sw.js'), '// service worker\n', 'utf8');
  fs.writeFileSync(path.join(tmpDir, 'workbox-1234abcd.js'), '// workbox runtime\n', 'utf8');
  fs.writeFileSync(path.join(tmpDir, 'robots.txt'), 'User-agent: *\nAllow: /\n', 'utf8');
  return tmpDir;
}

function createMockSentryRuntime(enabled: boolean): {
  runtime: ServerSentryRuntime;
  setupCalls: express.Express[];
  flushTimeouts: number[];
} {
  const setupCalls: express.Express[] = [];
  const flushTimeouts: number[] = [];
  const runtime: ServerSentryRuntime = {
    enabled,
    setupExpressErrorHandler: (app: express.Express) => {
      setupCalls.push(app);
    },
    captureException: () => {},
    flush: async (timeoutMs = 2000) => {
      flushTimeouts.push(timeoutMs);
    },
  };
  return { runtime, setupCalls, flushTimeouts };
}

interface MockResponseCapture {
  headersSent: boolean;
  locals: Record<string, unknown>;
  statusCode: number | null;
  jsonBody: unknown;
  status: (code: number) => MockResponseCapture;
  json: (payload: unknown) => MockResponseCapture;
}

function createMockResponse(
  options: {
    headersSent?: boolean;
    locals?: Record<string, unknown>;
  } = {},
): MockResponseCapture {
  const res: MockResponseCapture = {
    headersSent: options.headersSent ?? false,
    locals: { ...(options.locals ?? {}) },
    statusCode: null,
    jsonBody: null,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.jsonBody = payload;
      return res;
    },
  };
  return res;
}

describe('server.ts entry seams and lifecycle integration', () => {
  it('supports default createApp() options without explicit arguments', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    let close: (() => Promise<void>) | undefined;
    try {
      const app = await createApp();
      const srv = await listenOnEphemeralPort(app);
      close = srv.close;

      const healthRes = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.ok(healthRes.headers.get('x-request-id'));
    } finally {
      if (close) await close();
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });

  it('rejects unauthenticated /api/fm27 requests and passes valid HUB_ACCESS_TOKEN through next()', async () => {
    const config = loadServerConfig({
      GEMINI_API_KEY: 'test-key',
      HUB_ACCESS_TOKEN: 'entry-secret-token',
    } as NodeJS.ProcessEnv);
    const app = await createApp({ config, serveFrontend: false });
    const srv = await listenOnEphemeralPort(app);
    try {
      const rejected = await fetch(`${srv.baseUrl}/api/fm27/usage-summary`);
      assert.equal(rejected.status, 401);
      const rejectedBody = (await rejected.json()) as { error?: string };
      assert.match(String(rejectedBody.error), /HUB_ACCESS_TOKEN/);

      const invalid = await fetch(`${srv.baseUrl}/api/fm27/usage-summary`, {
        headers: { Authorization: 'Bearer wrong-token' },
      });
      assert.equal(invalid.status, 401);

      const allowed = await fetch(`${srv.baseUrl}/api/fm27/usage-summary`, {
        headers: { Authorization: 'Bearer entry-secret-token' },
      });
      assert.equal(allowed.status, 200);
    } finally {
      await srv.close();
    }
  });

  it('R774: enforces HUB_ACCESS_TOKEN and separate HTTP 429 rate-limit buckets on decode-status and decode-save/init', async () => {
    const config = loadServerConfig({
      GEMINI_API_KEY: 'test-key',
      HUB_ACCESS_TOKEN: 'decode-secret-token',
      RATE_LIMIT_MAX_REQUESTS: '2',
      RATE_LIMIT_WINDOW_MS: '60000',
    } as NodeJS.ProcessEnv);
    const app = await createApp({ config, serveFrontend: false });
    const srv = await listenOnEphemeralPort(app);
    try {
      // 1. GET /api/fm27/decode-status auth checks
      const statusNoToken = await fetch(`${srv.baseUrl}/api/fm27/decode-status`);
      assert.equal(statusNoToken.status, 401);

      const statusWrongToken = await fetch(`${srv.baseUrl}/api/fm27/decode-status`, {
        headers: { Authorization: 'Bearer wrong-token' },
      });
      assert.equal(statusWrongToken.status, 401);

      const authHeaders = { Authorization: 'Bearer decode-secret-token' };
      const statusOk1 = await fetch(`${srv.baseUrl}/api/fm27/decode-status`, {
        headers: authHeaders,
      });
      assert.equal(statusOk1.status, 200);
      const statusBody = (await statusOk1.json()) as { serverDecodeAvailable?: boolean };
      assert.equal(typeof statusBody.serverDecodeAvailable, 'boolean');

      const statusOk2 = await fetch(`${srv.baseUrl}/api/fm27/decode-status`, {
        headers: authHeaders,
      });
      assert.equal(statusOk2.status, 200);

      // 3rd request exceeds standard rateLimitMaxRequests (2) -> HTTP 429
      const statusThrottled = await fetch(`${srv.baseUrl}/api/fm27/decode-status`, {
        headers: authHeaders,
      });
      assert.equal(statusThrottled.status, 429);

      // 2. POST /api/fm27/decode-save/init auth checks & separate 600-request bucket
      const initNoToken = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: 'test.fm', totalBytes: 1024 }),
      });
      assert.equal(initNoToken.status, 401);

      const initWrongToken = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer wrong-token',
        },
        body: JSON.stringify({ fileName: 'test.fm', totalBytes: 1024 }),
      });
      assert.equal(initWrongToken.status, 401);

      // Exhausting decode-status must NOT exhaust decode-save/init
      const initHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer decode-secret-token',
      };
      const initValid = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: initHeaders,
        body: JSON.stringify({ fileName: 'test.fm', totalBytes: 0 }),
      });
      assert.ok(
        [200, 400, 503].includes(initValid.status),
        `Expected decode-save/init to pass auth & rate limit, got HTTP ${initValid.status}`,
      );

      // Consume the remaining 599 requests in the 600-request decodeGuard bucket
      for (let offset = 0; offset < 599; offset += 50) {
        const batchSize = Math.min(50, 599 - offset);
        await Promise.all(
          Array.from({ length: batchSize }, () =>
            fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
              method: 'POST',
              headers: initHeaders,
              body: JSON.stringify({ fileName: 'test.fm', totalBytes: 0 }),
            }),
          ),
        );
      }

      // 601st request must be throttled with HTTP 429
      const initThrottled = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: initHeaders,
        body: JSON.stringify({ fileName: 'test.fm', totalBytes: 0 }),
      });
      assert.equal(initThrottled.status, 429);
    } finally {
      await srv.close();
    }
  });

  it('registers Sentry Express error handler only when sentryRuntime.enabled is true', async () => {
    const config = loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv);

    const enabledSentry = createMockSentryRuntime(true);
    const appWithSentry = await createApp({
      config,
      sentryRuntime: enabledSentry.runtime,
      serveFrontend: false,
    });
    assert.equal(enabledSentry.setupCalls.length, 1);
    assert.equal(enabledSentry.setupCalls[0], appWithSentry);

    const disabledSentry = createMockSentryRuntime(false);
    await createApp({
      config,
      sentryRuntime: disabledSentry.runtime,
      serveFrontend: false,
    });
    assert.equal(disabledSentry.setupCalls.length, 0);
  });

  it('captures uncaught Express API errors only once across setupExpressErrorHandler and createApiErrorMiddleware', async () => {
    const captured: Array<{ error: unknown; context?: ServerSentryCaptureContext }> = [];
    const sentryRuntime: ServerSentryRuntime = {
      enabled: true,
      setupExpressErrorHandler: (targetApp: express.Express) => {
        targetApp.use(
          (
            err: unknown,
            _req: express.Request,
            res: express.Response & { sentry?: string },
            next: express.NextFunction,
          ) => {
            sentryRuntime.captureException(err);
            res.sentry = 'evt-express-1';
            next(err);
          },
        );
      },
      captureException: (error: unknown, context?: ServerSentryCaptureContext) => {
        captured.push({ error, context });
      },
      flush: async () => {},
    };

    const config = loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv);
    const app = express();
    setServerSentryRuntime(sentryRuntime);
    app.use((_req, res, next) => {
      res.locals.requestId = 'req-uncaught-1';
      res.locals.requestStartedAtMs = Date.now();
      next();
    });
    app.get('/api/fm27/uncaught-boom', () => {
      throw new Error('Uncaught Express explosion');
    });
    sentryRuntime.setupExpressErrorHandler(app);
    app.use(createApiErrorMiddleware({ skipSentryCapture: sentryRuntime.enabled }));

    const srv = await listenOnEphemeralPort(app);
    const originalConsoleError = console.error;
    const logged: string[] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    };
    try {
      const res = await fetch(`${srv.baseUrl}/api/fm27/uncaught-boom`);
      assert.equal(res.status, 500);
      const body = (await res.json()) as { error?: string; status?: number; requestId?: string };
      assert.equal(body.status, 500);
      assert.equal(body.requestId, 'req-uncaught-1');
      assert.match(String(body.error), /Uncaught Express explosion/);
      assert.equal(logged.length, 1);
      assert.equal(captured.length, 1);

      // Also verify standalone createApiErrorMiddleware skips Sentry when res.sentry is already populated
      const standalone = createApiErrorMiddleware();
      const mockReq = { path: '/api/fm27/uncaught-boom', method: 'GET' } as express.Request;
      const mockRes = Object.assign(
        createMockResponse({ locals: { requestId: 'req-uncaught-2' } }),
        { sentry: 'evt-already-captured' },
      );
      standalone(
        { message: 'Already captured by Sentry middleware' },
        mockReq,
        mockRes as unknown as express.Response,
        () => assert.fail('500 should not delegate to next'),
      );
      assert.equal(mockRes.statusCode, 500);
      assert.equal(captured.length, 1);
    } finally {
      console.error = originalConsoleError;
      setServerSentryRuntime(null);
      await srv.close();
      // Keep config referenced
      assert.equal(config.geminiApiKey, 'test-key');
    }
  });

  it('handles every createApiErrorMiddleware branch cleanly', () => {
    const middleware = createApiErrorMiddleware();

    // 1. Non-API request delegates to next(err)
    {
      const err: ApiErrorLike = { message: 'non-api failure' };
      const req = { path: '/squad', originalUrl: '/squad', method: 'GET' } as express.Request;
      const res = createMockResponse();
      let forwarded: unknown;
      middleware(err, req, res as unknown as express.Response, (nextErr?: unknown) => {
        forwarded = nextErr;
      });
      assert.equal(forwarded, err);
      assert.equal(res.statusCode, null);
    }

    // 2. headersSent=true delegates to next(err)
    {
      const err: ApiErrorLike = { message: 'streamed error' };
      const req = { path: '/api/fm27/tactical-chat', method: 'POST' } as express.Request;
      const res = createMockResponse({ headersSent: true });
      let forwarded: unknown;
      middleware(err, req, res as unknown as express.Response, (nextErr?: unknown) => {
        forwarded = nextErr;
      });
      assert.equal(forwarded, err);
      assert.equal(res.statusCode, null);
    }

    // 3. 413 PayloadTooLarge variants (type, status, statusCode, name)
    for (const payloadErr of [
      { type: 'entity.too.large' },
      { status: 413 },
      { statusCode: 413 },
      { name: 'PayloadTooLargeError' },
    ] satisfies ApiErrorLike[]) {
      const req = { path: '/api/fm27/tactical-chat', method: 'POST' } as express.Request;
      const res = createMockResponse({ locals: { requestId: 'req-413' } });
      middleware(payloadErr, req, res as unknown as express.Response, () => {
        assert.fail('413 error should not delegate to next');
      });
      assert.equal(res.statusCode, 413);
      const body = res.jsonBody as { error?: string; requestId?: string };
      assert.match(String(body.error), /too large/i);
      assert.equal(body.requestId, 'req-413');
    }

    // 4. 400 entity.parse.failed
    {
      const req = { path: '/api/fm27/tactical-chat', method: 'POST' } as express.Request;
      const res = createMockResponse({ locals: { requestId: 'req-400' } });
      middleware({ type: 'entity.parse.failed' }, req, res as unknown as express.Response, () => {
        assert.fail('400 parse error should not delegate to next');
      });
      assert.equal(res.statusCode, 400);
      const body = res.jsonBody as { error?: string; requestId?: string };
      assert.match(String(body.error), /Malformed JSON/i);
      assert.equal(body.requestId, 'req-400');
    }

    // 5. Custom 4xx via status and statusCode (no 5xx server error log)
    {
      const req = { path: '', originalUrl: '/api', method: 'POST' } as express.Request;
      const resByStatus = createMockResponse({ locals: { requestId: 'req-422' } });
      middleware(
        { status: 422, message: 'Unprocessable entity' },
        req,
        resByStatus as unknown as express.Response,
        () => assert.fail('422 should not call next'),
      );
      assert.equal(resByStatus.statusCode, 422);
      assert.deepEqual(resByStatus.jsonBody, {
        error: 'Unprocessable entity',
        status: 422,
        requestId: 'req-422',
      });

      const resByStatusCode = createMockResponse();
      middleware(
        { statusCode: 429, message: 'Too many requests' },
        req,
        resByStatusCode as unknown as express.Response,
        () => assert.fail('429 should not call next'),
      );
      assert.equal(resByStatusCode.statusCode, 429);
      const body = resByStatusCode.jsonBody as {
        error?: string;
        status?: number;
        requestId?: string;
      };
      assert.equal(body.error, 'Too many requests');
      assert.equal(body.status, 429);
      assert.ok(typeof body.requestId === 'string' && body.requestId.length > 0);
    }

    // 6. 5xx errors log structured server errors, redact secrets, and handle missing message/status
    {
      const originalConsoleError = console.error;
      const loggedLines: string[] = [];
      console.error = (...args: unknown[]) => {
        loggedLines.push(args.map(String).join(' '));
      };
      try {
        const req = { path: '/api/fm27/boom', method: 'POST' } as express.Request;
        const res = createMockResponse({
          locals: { requestId: 'req-500', requestStartedAtMs: Date.now() - 25 },
        });
        middleware(
          { message: 'Database failed with GEMINI_API_KEY=AIzaSySecretTokenValue123456' },
          req,
          res as unknown as express.Response,
          () => assert.fail('500 should not call next'),
        );
        assert.equal(res.statusCode, 500);
        const body = res.jsonBody as { error?: string; status?: number; requestId?: string };
        assert.equal(body.status, 500);
        assert.equal(body.requestId, 'req-500');
        assert.doesNotMatch(String(body.error), /AIzaSySecretTokenValue123456/);
        assert.equal(loggedLines.length, 1);

        const resEmptyMsg = createMockResponse();
        middleware(
          { status: 503, message: '' },
          req,
          resEmptyMsg as unknown as express.Response,
          () => assert.fail('503 should not call next'),
        );
        assert.equal(resEmptyMsg.statusCode, 503);
        const emptyBody = resEmptyMsg.jsonBody as { error?: string; status?: number };
        assert.equal(emptyBody.error, 'Unexpected server API error.');
        assert.equal(emptyBody.status, 503);
        assert.equal(loggedLines.length, 2);
      } finally {
        console.error = originalConsoleError;
      }
    }
  });

  it('serves production static assets with cache headers, SPA index fallback, and strict JSON 404 for /api/*', async () => {
    const tmpDist = createTempDistDir();
    const config = loadServerConfig({
      NODE_ENV: 'production',
      GEMINI_API_KEY: 'test-key',
    } as NodeJS.ProcessEnv);
    const app = await createApp({
      config,
      serveFrontend: true,
      distPath: tmpDist,
    });
    const srv = await listenOnEphemeralPort(app);
    try {
      const assetRes = await fetch(`${srv.baseUrl}/assets/index-abc123.js`);
      assert.equal(assetRes.status, 200);
      const assetCache = assetRes.headers.get('cache-control') ?? '';
      assert.match(assetCache, /max-age=31536000/);
      assert.match(assetCache, /immutable/);

      const swRes = await fetch(`${srv.baseUrl}/sw.js`);
      assert.equal(swRes.status, 200);
      assert.equal(swRes.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');

      const wbRes = await fetch(`${srv.baseUrl}/workbox-1234abcd.js`);
      assert.equal(wbRes.status, 200);
      assert.equal(wbRes.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');

      const robotsRes = await fetch(`${srv.baseUrl}/robots.txt`);
      assert.equal(robotsRes.status, 200);
      assert.notEqual(
        robotsRes.headers.get('cache-control'),
        'no-cache, no-store, must-revalidate',
      );

      const spaRes = await fetch(`${srv.baseUrl}/squad/players/42`);
      assert.equal(spaRes.status, 200);
      assert.equal(spaRes.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');
      const spaHtml = await spaRes.text();
      assert.match(spaHtml, /FM27 Test SPA Shell/);

      const apiMissRes = await fetch(`${srv.baseUrl}/api/does-not-exist`);
      assert.equal(apiMissRes.status, 404);
      assert.match(apiMissRes.headers.get('content-type') ?? '', /application\/json/);
      const apiMissJson = (await apiMissRes.json()) as { error?: string };
      assert.equal(apiMissJson.error, 'API endpoint not found: GET /api/does-not-exist');

      const apiRootRes = await fetch(`${srv.baseUrl}/api`);
      assert.equal(apiRootRes.status, 404);
      const apiRootJson = (await apiRootRes.json()) as { error?: string };
      assert.equal(apiRootJson.error, 'API endpoint not found: GET /api');

      const mapRes = await fetch(`${srv.baseUrl}/assets/index-abc123.js.map`);
      assert.equal(mapRes.status, 404);
    } finally {
      await srv.close();
      fs.rmSync(tmpDist, { recursive: true, force: true });
    }
  });

  it('boots via startServer on port 0, handles SIGTERM gracefully once, ignores duplicate signals, and cleans up listeners via dispose()', async () => {
    const tmpDist = createTempDistDir();
    const signalBus = new EventEmitter();

    const config = {
      ...loadServerConfig({
        NODE_ENV: 'production',
        GEMINI_API_KEY: 'test-key',
      } as NodeJS.ProcessEnv),
      port: 0,
    };

    const geminiService = new GeminiService({ config });
    let geminiShutdownCalls = 0;
    geminiService.shutdown = async () => {
      geminiShutdownCalls += 1;
    };

    const mockSentry = createMockSentryRuntime(false);
    let warmCalls = 0;
    let cleanupCalls = 0;
    let posthogShutdownCalls = 0;
    const exitCodes: number[] = [];

    let resolveExit: (() => void) | undefined;
    const exited = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });

    const started = await startServer({
      config,
      host: '127.0.0.1',
      distPath: tmpDist,
      serveFrontend: true,
      geminiService,
      sentryRuntime: mockSentry.runtime,
      signalTarget: signalBus,
      warmPythonRuntime: () => {
        warmCalls += 1;
      },
      cleanupUploadsAndJobs: async () => {
        cleanupCalls += 1;
      },
      shutdownPostHog: async () => {
        posthogShutdownCalls += 1;
      },
      exit: (code: number) => {
        exitCodes.push(code);
        resolveExit?.();
      },
    });

    try {
      assert.equal(warmCalls, 1);
      assert.equal(signalBus.listenerCount('SIGTERM'), 1);
      assert.equal(signalBus.listenerCount('SIGINT'), 1);

      const address = started.server.address();
      assert.ok(address && typeof address !== 'string');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);

      const spaRes = await fetch(`${baseUrl}/`);
      assert.equal(spaRes.status, 200);
      assert.match(await spaRes.text(), /FM27 Test SPA Shell/);

      // Emit SIGTERM followed immediately by SIGINT to verify shuttingDown deduplication
      signalBus.emit('SIGTERM');
      signalBus.emit('SIGINT');
      await exited;

      assert.deepEqual(exitCodes, [0]);
      assert.equal(cleanupCalls, 1);
      assert.equal(geminiShutdownCalls, 1);
      assert.equal(posthogShutdownCalls, 1);
      assert.deepEqual(mockSentry.flushTimeouts, [2000]);
    } finally {
      started.dispose();
      await new Promise<void>((resolve) => started.server.close(() => resolve()));
      fs.rmSync(tmpDist, { recursive: true, force: true });
    }

    assert.equal(signalBus.listenerCount('SIGTERM'), 0);
    assert.equal(signalBus.listenerCount('SIGINT'), 0);
  });

  it('handles SIGINT graceful shutdown via startServer and registers/disposes default process listeners cleanly', async () => {
    const signalBus = new EventEmitter();
    const config = {
      ...loadServerConfig({
        NODE_ENV: 'production',
        GEMINI_API_KEY: 'test-key',
      } as NodeJS.ProcessEnv),
      port: 0,
    };

    const geminiService = new GeminiService({ config });
    geminiService.shutdown = async () => {};
    const mockSentry = createMockSentryRuntime(false);

    let cleanupCalls = 0;
    const exitCodes: number[] = [];
    let resolveExit: (() => void) | undefined;
    const exited = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });

    const started = await startServer({
      config,
      host: '127.0.0.1',
      serveFrontend: false,
      geminiService,
      sentryRuntime: mockSentry.runtime,
      signalTarget: signalBus,
      warmPythonRuntime: () => {},
      cleanupUploadsAndJobs: async () => {
        cleanupCalls += 1;
      },
      shutdownPostHog: async () => {},
      exit: (code: number) => {
        exitCodes.push(code);
        resolveExit?.();
      },
    });

    try {
      signalBus.emit('SIGINT');
      await exited;
      assert.deepEqual(exitCodes, [0]);
      assert.equal(cleanupCalls, 1);
    } finally {
      started.dispose();
      await new Promise<void>((resolve) => started.server.close(() => resolve()));
    }

    assert.equal(signalBus.listenerCount('SIGTERM'), 0);
    assert.equal(signalBus.listenerCount('SIGINT'), 0);

    // Also verify default process signal registration and clean disposal without emitting on process
    const initialSigTermCount = process.listenerCount('SIGTERM');
    const initialSigIntCount = process.listenerCount('SIGINT');
    const defaultSignalServer = await startServer({
      config,
      host: '127.0.0.1',
      serveFrontend: false,
      geminiService,
      sentryRuntime: mockSentry.runtime,
      warmPythonRuntime: () => {},
      exit: () => {},
    });
    try {
      assert.equal(process.listenerCount('SIGTERM'), initialSigTermCount + 1);
      assert.equal(process.listenerCount('SIGINT'), initialSigIntCount + 1);
    } finally {
      defaultSignalServer.dispose();
      await new Promise<void>((resolve) => defaultSignalServer.server.close(() => resolve()));
    }
    assert.equal(process.listenerCount('SIGTERM'), initialSigTermCount);
    assert.equal(process.listenerCount('SIGINT'), initialSigIntCount);
  });

  it('rejects startServer immediately when REQUIRE_SENTRY_DSN is enabled and server Sentry is disabled', async () => {
    const config = {
      ...loadServerConfig({
        NODE_ENV: 'production',
        GEMINI_API_KEY: 'test-key',
        REQUIRE_SENTRY_DSN: 'true',
        VITE_SENTRY_DSN: 'https://frontend@o1.ingest.de.sentry.io/1',
      } as NodeJS.ProcessEnv),
      port: 0,
    };
    const disabledSentry = createMockSentryRuntime(false);
    let warmCalls = 0;

    await assert.rejects(
      () =>
        startServer({
          config,
          host: '127.0.0.1',
          serveFrontend: false,
          sentryRuntime: disabledSentry.runtime,
          warmPythonRuntime: () => {
            warmCalls += 1;
          },
          exit: () => {},
        }),
      /REQUIRE_SENTRY_DSN is enabled/i,
    );
    assert.equal(warmCalls, 0);

    const enabledSentry = createMockSentryRuntime(true);
    const started = await startServer({
      config,
      host: '127.0.0.1',
      serveFrontend: false,
      sentryRuntime: enabledSentry.runtime,
      warmPythonRuntime: () => {
        warmCalls += 1;
      },
      exit: () => {},
    });
    try {
      assert.equal(warmCalls, 1);
    } finally {
      started.dispose();
      await new Promise<void>((resolve) => started.server.close(() => resolve()));
    }
  });

  it('R586: executes the belt-and-braces /api 404 fallback middleware and dev-mode Vite middleware with a stubbed loader', async () => {
    const devConfig = loadServerConfig({
      NODE_ENV: 'development',
      GEMINI_API_KEY: 'test-key',
    } as NodeJS.ProcessEnv);

    const receivedViteOptions: Array<{ server: { middlewareMode: true }; appType: 'spa' }> = [];
    const app = await createApp({
      config: devConfig,
      serveFrontend: true,
      loadViteServer: async (viteOpts) => {
        receivedViteOptions.push(viteOpts);
        return {
          middlewares: (_req, res) => {
            res.status(200).type('text/html').send('<html><body>Stub Vite Dev Shell</body></html>');
          },
        };
      },
    });

    assert.deepEqual(receivedViteOptions, [{ server: { middlewareMode: true }, appType: 'spa' }]);

    // 1. Verify stubbed Vite middleware serves non-API routes while /api/* still returns JSON 404
    const srv = await listenOnEphemeralPort(app);
    try {
      const devHtmlRes = await fetch(`${srv.baseUrl}/tactics`);
      assert.equal(devHtmlRes.status, 200);
      assert.match(await devHtmlRes.text(), /Stub Vite Dev Shell/);

      const api404Res = await fetch(`${srv.baseUrl}/api/unknown-dev-route`);
      assert.equal(api404Res.status, 404);
      assert.match(api404Res.headers.get('content-type') ?? '', /application\/json/);
    } finally {
      await srv.close();
    }

    // 2. Directly exercise the belt-and-braces app.use('/api', ...) fallback handler on Express router stack
    const routerStack = (
      app as unknown as {
        router?: {
          stack?: Array<{
            handle?: express.RequestHandler;
            route?: unknown;
          }>;
        };
      }
    ).router?.stack;
    assert.ok(Array.isArray(routerStack), 'Expected Express router stack');
    const fallbackLayer = routerStack.find(
      (layer) =>
        !layer.route &&
        typeof layer.handle === 'function' &&
        layer.handle.toString().includes('req.originalUrl'),
    );
    assert.ok(fallbackLayer?.handle, 'Expected belt-and-braces /api fallback middleware layer');

    const mockRes = createMockResponse();
    fallbackLayer.handle(
      { method: 'POST', originalUrl: '/api/belt-and-braces-miss' } as express.Request,
      mockRes as unknown as express.Response,
      () => assert.fail('belt-and-braces /api 404 middleware should not call next'),
    );
    assert.equal(mockRes.statusCode, 404);
    assert.deepEqual(mockRes.jsonBody, {
      error: 'API endpoint not found: POST /api/belt-and-braces-miss',
    });
  });

  it('R586: invokes default process.exit callback and fires the 8-second forced shutdown timer without waiting 8 real seconds', async () => {
    const config = {
      ...loadServerConfig({
        NODE_ENV: 'production',
        GEMINI_API_KEY: 'test-key',
      } as NodeJS.ProcessEnv),
      port: 0,
    };

    // 1. Default exit callback (omitting options.exit) invokes process.exit(0)
    {
      const signalBus = new EventEmitter();
      const geminiService = new GeminiService({ config });
      geminiService.shutdown = async () => {};
      const mockSentry = createMockSentryRuntime(false);

      const originalProcessExit = process.exit;
      const recordedExitCodes: number[] = [];
      let resolveExit: (() => void) | undefined;
      const exited = new Promise<void>((resolve) => {
        resolveExit = resolve;
      });
      process.exit = ((code?: number) => {
        recordedExitCodes.push(code ?? 0);
        resolveExit?.();
        return undefined as never;
      }) as typeof process.exit;

      const started = await startServer({
        config,
        host: '127.0.0.1',
        serveFrontend: false,
        geminiService,
        sentryRuntime: mockSentry.runtime,
        signalTarget: signalBus,
        warmPythonRuntime: () => {},
        cleanupUploadsAndJobs: async () => {},
        shutdownPostHog: async () => {},
      });

      try {
        signalBus.emit('SIGTERM');
        await exited;
        assert.deepEqual(recordedExitCodes, [0]);
      } finally {
        process.exit = originalProcessExit;
        started.dispose();
        await new Promise<void>((resolve) => started.server.close(() => resolve()));
      }
    }

    // 2. 8-second forced shutdown timer callback fires exit(0) when server.close stalls
    {
      const signalBus = new EventEmitter();
      const geminiService = new GeminiService({ config });
      geminiService.shutdown = async () => {};
      const mockSentry = createMockSentryRuntime(false);

      const originalSetTimeout = globalThis.setTimeout;
      const originalClearTimeout = globalThis.clearTimeout;
      let capturedForceCallback: (() => void) | null = null;
      let unrefCalled = false;
      const fakeTimerHandle = {
        unref: () => {
          unrefCalled = true;
          return fakeTimerHandle;
        },
      } as unknown as ReturnType<typeof setTimeout>;

      globalThis.setTimeout = ((
        fn: (...args: unknown[]) => void,
        delay?: number,
        ...args: unknown[]
      ) => {
        if (delay === 8_000) {
          capturedForceCallback = () => fn(...args);
          return fakeTimerHandle;
        }
        return originalSetTimeout(fn, delay, ...args);
      }) as typeof setTimeout;
      globalThis.clearTimeout = ((handle?: ReturnType<typeof setTimeout>) => {
        if (handle === fakeTimerHandle) return;
        originalClearTimeout(handle);
      }) as typeof clearTimeout;

      const exitCodes: number[] = [];
      const started = await startServer({
        config,
        host: '127.0.0.1',
        serveFrontend: false,
        geminiService,
        sentryRuntime: mockSentry.runtime,
        signalTarget: signalBus,
        warmPythonRuntime: () => {},
        cleanupUploadsAndJobs: async () => {},
        shutdownPostHog: async () => {},
        exit: (code: number) => {
          exitCodes.push(code);
        },
      });

      // Override server.close so graceful shutdown stalls and does not race the forced timer
      const realClose = started.server.close.bind(started.server);
      started.server.close = ((_cb?: (err?: Error) => void) =>
        started.server) as typeof started.server.close;

      try {
        signalBus.emit('SIGTERM');
        assert.equal(unrefCalled, true, 'Forced shutdown timer must call .unref()');
        assert.ok(
          capturedForceCallback,
          'Expected 8-second forced shutdown timer to be registered',
        );
        assert.deepEqual(exitCodes, []);

        (capturedForceCallback as () => void)();
        assert.deepEqual(exitCodes, [0]);
      } finally {
        globalThis.setTimeout = originalSetTimeout;
        globalThis.clearTimeout = originalClearTimeout;
        started.dispose();
        await new Promise<void>((resolve) => realClose(() => resolve()));
      }
      // 3. Startup telemetry warnings & assertion without explicit sentryRuntime
      const warnings: string[] = [];
      const collected = logStartupTelemetryWarnings(
        {
          nodeEnv: 'production',
          posthogHostMismatchWarning: 'PostHog host mismatch detected',
          sentryDsn: null,
        },
        undefined,
        (msg) => warnings.push(msg),
      );
      assert.equal(collected.length, 2);
      assert.deepEqual(warnings, collected);
      assert.deepEqual(
        collectStartupTelemetryWarnings({
          nodeEnv: 'development',
          posthogHostMismatchWarning: null,
          sentryDsn: 'https://key@o1.ingest.de.sentry.io/1',
        }),
        [],
      );
      assert.throws(
        () =>
          assertRequiredServerTelemetry({
            nodeEnv: 'production',
            sentryDsn: null,
            requireSentryDsn: true,
          }),
        /REQUIRE_SENTRY_DSN/,
      );
      assert.doesNotThrow(() =>
        assertRequiredServerTelemetry({
          nodeEnv: 'production',
          sentryDsn: 'https://key@o1.ingest.de.sentry.io/1',
          requireSentryDsn: true,
        }),
      );
    }
  });

  it('R739: createApiErrorMiddleware suppresses Sentry capture when opt-out headers are present', () => {
    const sentryCaptured: unknown[] = [];
    setServerSentryRuntime({
      enabled: true,
      captureException: (err: unknown) => {
        sentryCaptured.push(err);
      },
    });

    const origError = console.error;
    console.error = () => {};
    try {
      const middleware = createApiErrorMiddleware();
      for (const headers of [
        { 'x-fm27-telemetry-opt-out': '1' },
        { 'sec-gpc': '1' },
        { dnt: '1' },
      ]) {
        const req = {
          path: '/api/fm27/tactical-chat',
          originalUrl: '/api/fm27/tactical-chat',
          method: 'POST',
          headers,
        } as unknown as express.Request;
        const res = createMockResponse({ locals: { requestId: 'req-optout-500' } });
        middleware(
          new Error('unhandled-optout-boom'),
          req,
          res as unknown as express.Response,
          () => assert.fail('500 should not delegate to next'),
        );
        assert.equal(res.statusCode, 500);
      }
      assert.equal(sentryCaptured.length, 0);
    } finally {
      console.error = origError;
      setServerSentryRuntime(null);
    }
  });
});
