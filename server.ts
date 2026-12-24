import express from 'express';
import type { Server } from 'node:http';
import compression from 'compression';
import helmet from 'helmet';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { loadServerConfig, type ServerConfig } from './server/config.ts';
import { GeminiService } from './server/geminiService.ts';
import { createFm27Router } from './server/routes/fm27Routes.ts';
import {
  cleanupAllPendingUploadsAndJobs,
  createFmDecodeRouter,
  warmServerPythonRuntime,
} from './server/routes/fmDecodeRoutes.ts';
import { handleBodyParserError } from './server/middleware/bodyParserErrorMiddleware.ts';
import {
  createSecurityGuard,
  extractProvidedHubToken,
  verifyHubAccessToken,
} from './server/middleware/securityGuard.ts';
import { buildContentSecurityPolicy } from './server/contentSecurityPolicy.ts';
import { isTelemetryOptOutRequest } from './server/aiObservability.ts';
import {
  buildServerErrorEvent,
  logServerError,
  setServerSentryRuntime,
} from './server/errorReporting.ts';
import { emitPostHogLog, shutdownPostHogLogs } from './server/posthogLogs.ts';
import {
  createServerSentryRuntime,
  type ServerSentryRuntime,
} from './server/sentryObservability.ts';
import { redactSensitiveText } from './src/utils/errorRedaction.ts';

dotenv.config();

export interface ViteMiddlewareServerLike {
  middlewares: express.RequestHandler;
}

export interface CreateAppOptions {
  config?: ServerConfig;
  geminiService?: GeminiService;
  sentryRuntime?: ServerSentryRuntime;
  serveFrontend?: boolean;
  distPath?: string;
  loadViteServer?: (options: {
    server: { middlewareMode: true };
    appType: 'spa';
  }) => Promise<ViteMiddlewareServerLike>;
}

export interface ApiErrorLike {
  type?: string;
  status?: number;
  name?: string;
  message?: string;
  stack?: string;
  statusCode?: number;
}

export interface SignalTargetLike {
  on: (event: 'SIGTERM' | 'SIGINT', listener: () => void) => unknown;
  off: (event: 'SIGTERM' | 'SIGINT', listener: () => void) => unknown;
}

export interface StartServerOptions {
  config?: ServerConfig;
  host?: string;
  distPath?: string;
  serveFrontend?: boolean;
  warmPythonRuntime?: () => void;
  cleanupUploadsAndJobs?: () => Promise<void> | void;
  shutdownPostHog?: () => Promise<void> | void;
  geminiService?: GeminiService;
  sentryRuntime?: ServerSentryRuntime;
  signalTarget?: SignalTargetLike;
  exit?: (code: number) => void;
}

export interface StartedServer {
  app: express.Express;
  server: Server;
  dispose: () => void;
}

const NO_CACHE_STATIC_FILES = new Set([
  'index.html',
  'sw.js',
  'registerSW.js',
  'fm-save-worker.js',
  'fm-save-mapper.py',
  'fm_fmsave_adapter.py',
  'fm_layout_patcher.py',
  'manifest.json',
]);

function isApiRequest(req: express.Request): boolean {
  const requestPath = req.path || req.originalUrl || '';
  return requestPath === '/api' || requestPath.startsWith('/api/');
}

export interface ApiErrorMiddlewareOptions {
  skipSentryCapture?: boolean;
}

export function createApiErrorMiddleware(
  options: ApiErrorMiddlewareOptions = {},
): express.ErrorRequestHandler {
  return (
    err: ApiErrorLike,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (!isApiRequest(req)) {
      return next(err);
    }
    // A partially written response cannot be converted to JSON safely.
    if (res.headersSent) {
      return next(err);
    }
    const requestId = (res.locals.requestId as string | undefined) || randomUUID();
    if (
      handleBodyParserError(err, res, {
        payloadTooLargeMessage:
          'Request payload was too large (upload chunks are limited to 8 MB each; total .fm save limit is 1024 MB / 1 GB; attached screenshots are automatically compressed).',
        requestId,
      })
    ) {
      return;
    }
    const status =
      typeof err?.status === 'number' && err.status >= 400 && err.status < 600
        ? err.status
        : typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
          ? err.statusCode
          : 500;
    const startedAt = res.locals.requestStartedAtMs as number | undefined;
    const alreadyCapturedBySentry = Boolean(
      options.skipSentryCapture ||
      (res as express.Response & { sentry?: unknown }).sentry ||
      isTelemetryOptOutRequest(req.headers),
    );
    if (status >= 500) {
      logServerError(
        buildServerErrorEvent({
          requestId,
          method: req.method,
          path: req.path,
          status,
          durationMs: startedAt ? Date.now() - startedAt : undefined,
          error: err,
        }),
        { skipSentry: alreadyCapturedBySentry },
      );
    }
    return res.status(status).json({
      error:
        redactSensitiveText(err?.message || 'Unexpected server API error.', 1200) ||
        'Unexpected server API error.',
      status,
      requestId,
    });
  };
}

export async function createApp(options: CreateAppOptions = {}): Promise<express.Express> {
  const app = express();
  const config = options.config ?? loadServerConfig();
  const sentryRuntime =
    options.sentryRuntime ??
    createServerSentryRuntime({
      dsn: config.sentryDsn,
      environment: config.sentryEnvironment,
      release: config.sentryRelease,
      tracesSampleRate: config.sentryTracesSampleRate,
    });
  setServerSentryRuntime(sentryRuntime);
  const geminiService = options.geminiService ?? new GeminiService({ config });

  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  const csp = buildContentSecurityPolicy(config.nodeEnv);
  app.use(
    helmet({
      contentSecurityPolicy: csp.enabled
        ? { useDefaults: false, directives: csp.directives }
        : false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: false,
    }),
  );
  app.use(compression());
  app.use((_req, res, next) => {
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.locals.requestStartedAtMs = Date.now();
    res.setHeader('X-Request-Id', requestId);
    next();
  });
  // Reject unauthenticated /api/fm27/* requests before buffering up to 25 MB of JSON/binary payload
  if (config.hubAccessToken) {
    const expectedHubToken = config.hubAccessToken;
    app.use('/api/fm27', (req, res, next) => {
      const provided = extractProvidedHubToken(req);
      if (!verifyHubAccessToken(provided, expectedHubToken)) {
        return res.status(401).json({
          error: 'Unauthorized: invalid or missing HUB_ACCESS_TOKEN.',
        });
      }
      next();
    });
  }

  app.use(express.urlencoded({ limit: '64kb', extended: true }));

  // Mount modular API routers under /api
  app.use('/api', createFm27Router({ geminiService, sentryRuntime }));
  const decodeStatusGuard = createSecurityGuard({
    hubAccessToken: config.hubAccessToken,
    rateLimitWindowMs: config.rateLimitWindowMs,
    rateLimitMaxRequests: config.rateLimitMaxRequests,
  });
  app.use('/api/fm27/decode-status', decodeStatusGuard);
  const decodeGuard = createSecurityGuard({
    hubAccessToken: config.hubAccessToken,
    rateLimitWindowMs: config.rateLimitWindowMs,
    // Allow up to 600 chunked upload/poll requests per window for large saves up to 1 GB
    rateLimitMaxRequests: Math.max(config.rateLimitMaxRequests, 600),
  });
  app.use('/api/fm27/decode-save', decodeGuard);
  app.use('/api', createFmDecodeRouter({ autoTryLayout: true }));

  // Strict JSON 404 handler for any unmatched /api/* route BEFORE Vite/SPA HTML fallback
  app.all('/api/{*splat}', (req, res) => {
    return res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.path}`,
    });
  });
  app.all('/api', (req, res) => {
    return res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.path}`,
    });
  });
  // Belt-and-braces: no /api/* request may ever fall through to the SPA HTML shell
  app.use('/api', (req, res) => {
    return res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    });
  });

  if (sentryRuntime.enabled) {
    sentryRuntime.setupExpressErrorHandler(app);
  }

  app.use(createApiErrorMiddleware({ skipSentryCapture: sentryRuntime.enabled }));

  if (options.serveFrontend !== false) {
    if (config.nodeEnv !== 'production') {
      const createViteServer = options.loadViteServer ?? (await import('vite')).createServer;
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = options.distPath ?? path.join(process.cwd(), 'dist');
      app.use((req, res, next) => {
        if (req.path.endsWith('.map')) {
          res.status(404).end();
          return;
        }
        next();
      });
      app.use(
        '/assets',
        express.static(path.join(distPath, 'assets'), {
          maxAge: '1y',
          immutable: true,
        }),
      );
      app.use(
        express.static(distPath, {
          setHeaders(res, filePath) {
            const base = path.basename(filePath);
            if (NO_CACHE_STATIC_FILES.has(base) || /^workbox-.*\.js$/i.test(base)) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
          },
        }),
      );
      app.get('/{*splat}', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  return app;
}

export function collectStartupTelemetryWarnings(
  config: Pick<ServerConfig, 'nodeEnv' | 'posthogHostMismatchWarning' | 'sentryDsn'>,
  sentryRuntime?: Pick<ServerSentryRuntime, 'enabled'>,
): string[] {
  const warnings: string[] = [];
  if (config.posthogHostMismatchWarning) {
    warnings.push(`[telemetry] ${config.posthogHostMismatchWarning}`);
  }
  const sentryEnabled = sentryRuntime ? sentryRuntime.enabled : Boolean(config.sentryDsn);
  if (config.nodeEnv === 'production' && !sentryEnabled) {
    warnings.push(
      '[telemetry] SENTRY_DSN is unset in production; server Sentry error reporting is disabled.',
    );
  }
  return warnings;
}

export function assertRequiredServerTelemetry(
  config: Pick<ServerConfig, 'nodeEnv' | 'sentryDsn' | 'requireSentryDsn'>,
  sentryRuntime?: Pick<ServerSentryRuntime, 'enabled'>,
): void {
  const sentryEnabled = sentryRuntime ? sentryRuntime.enabled : Boolean(config.sentryDsn);
  if (config.requireSentryDsn && !sentryEnabled) {
    throw new Error(
      '[telemetry] REQUIRE_SENTRY_DSN is enabled, but SENTRY_DSN is unset or server Sentry failed to initialize. Configure SENTRY_DSN for fm27-command-hub-server (never reuse VITE_SENTRY_DSN).',
    );
  }
}

export function logStartupTelemetryWarnings(
  config: Pick<ServerConfig, 'nodeEnv' | 'posthogHostMismatchWarning' | 'sentryDsn'>,
  sentryRuntime?: Pick<ServerSentryRuntime, 'enabled'>,
  warn: (message: string) => void = console.warn,
): string[] {
  const warnings = collectStartupTelemetryWarnings(config, sentryRuntime);
  for (const warning of warnings) {
    warn(warning);
  }
  return warnings;
}

export async function startServer(options: StartServerOptions = {}): Promise<StartedServer> {
  const config = options.config ?? loadServerConfig();
  const sentryRuntime =
    options.sentryRuntime ??
    createServerSentryRuntime({
      dsn: config.sentryDsn,
      environment: config.sentryEnvironment,
      release: config.sentryRelease,
      tracesSampleRate: config.sentryTracesSampleRate,
    });
  const geminiService = options.geminiService ?? new GeminiService({ config });
  const host = options.host ?? '0.0.0.0';
  const warmPythonRuntime = options.warmPythonRuntime ?? warmServerPythonRuntime;
  const cleanupUploadsAndJobs = options.cleanupUploadsAndJobs ?? cleanupAllPendingUploadsAndJobs;
  const shutdownPostHog = options.shutdownPostHog ?? shutdownPostHogLogs;
  const exit = options.exit ?? ((code: number) => process.exit(code));

  assertRequiredServerTelemetry(config, sentryRuntime);
  logStartupTelemetryWarnings(config, sentryRuntime);
  const app = await createApp({
    config,
    geminiService,
    sentryRuntime,
    serveFrontend: options.serveFrontend ?? true,
    distPath: options.distPath,
  });

  const server = await new Promise<Server>((resolve, reject) => {
    const httpServer = app.listen(config.port, host, () => {
      httpServer.off('error', reject);
      const address = httpServer.address();
      const listeningPort = typeof address === 'object' && address ? address.port : config.port;
      console.log(`FM27 Command Hub running on http://localhost:${listeningPort}`);
      emitPostHogLog('info', 'FM27 Command Hub server started', {
        port: listeningPort,
        node_env: config.nodeEnv,
        hub_access_token_required: Boolean(config.hubAccessToken),
      });
      resolve(httpServer);
    });
    httpServer.once('error', reject);
  });

  warmPythonRuntime();

  let shuttingDown = false;
  const handleShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down FM27 Command Hub gracefully...`);
    emitPostHogLog('info', 'FM27 Command Hub server shutting down', { signal });
    const forceTimer = setTimeout(() => {
      exit(0);
    }, 8_000);
    forceTimer.unref();

    server.close(() => {
      void Promise.allSettled([
        cleanupUploadsAndJobs(),
        geminiService.shutdown(),
        shutdownPostHog(),
        sentryRuntime.flush(2000),
      ]).finally(() => {
        clearTimeout(forceTimer);
        exit(0);
      });
    });
  };

  const onSigTerm = () => handleShutdown('SIGTERM');
  const onSigInt = () => handleShutdown('SIGINT');
  const signalTarget = options.signalTarget;
  if (signalTarget) {
    signalTarget.on('SIGTERM', onSigTerm);
    signalTarget.on('SIGINT', onSigInt);
  } else {
    process.on('SIGTERM', onSigTerm);
    process.on('SIGINT', onSigInt);
  }

  const dispose = () => {
    if (signalTarget) {
      signalTarget.off('SIGTERM', onSigTerm);
      signalTarget.off('SIGINT', onSigInt);
    } else {
      process.off('SIGTERM', onSigTerm);
      process.off('SIGINT', onSigInt);
    }
  };

  return { app, server, dispose };
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  void startServer();
}
