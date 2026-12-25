import * as Sentry from '@sentry/node';
import type express from 'express';
import {
  redactFallbackSentrySpan,
  scrubSentryEvent,
  scrubSentrySpan,
} from '../src/utils/sentryEventScrubber.ts';
import { isTelemetryOptOutRequest, type HeaderLookupMap } from './aiObservability.ts';

export interface ServerSentryConfig {
  dsn?: string | null;
  environment?: string;
  release?: string | null;
  tracesSampleRate?: number;
}

export interface ServerSentryCaptureContext {
  tags?: Record<string, string | number | boolean>;
}

export interface ServerSentryModuleLike {
  init: (options: {
    dsn: string;
    environment?: string;
    release?: string;
    tracesSampleRate?: number;
    tracesSampler?: Sentry.NodeOptions['tracesSampler'];
    sendDefaultPii: boolean;
    beforeSend?: (event: Sentry.ErrorEvent, hint: Sentry.EventHint) => Sentry.ErrorEvent | null;
    beforeSendTransaction?: Sentry.NodeOptions['beforeSendTransaction'];
    beforeSendSpan?: Sentry.NodeOptions['beforeSendSpan'];
  }) => unknown;
  setupExpressErrorHandler: (app: express.Express) => unknown;
  captureException: (error: unknown, context?: ServerSentryCaptureContext) => unknown;
  flush: (timeoutMs?: number) => Promise<boolean>;
}

export interface ServerSentryRuntime {
  readonly enabled: boolean;
  setupExpressErrorHandler: (app: express.Express) => void;
  captureException: (error: unknown, context?: ServerSentryCaptureContext) => void;
  flush: (timeoutMs?: number) => Promise<void>;
}

export type ServerSentrySink = Pick<ServerSentryRuntime, 'enabled' | 'captureException'>;

function normalizeNonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Defense-in-depth server Sentry `beforeSend` / `beforeSendTransaction` privacy
 * scrubber. Strips user and sensitive HTTP request payloads, redacts
 * secrets/PII/save filenames across event fields, and fails closed (`null`) if
 * scrubbing throws.
 */
export function scrubServerSentryEventForPrivacy<T>(event: T): T | null {
  return scrubSentryEvent(event);
}

/**
 * Defense-in-depth server Sentry `beforeSendSpan` privacy scrubber for
 * `@sentry/node` v11 `StreamedSpanJSON` spans. Strips query/fragment/IP/header
 * attributes, sanitizes URLs and span names, and falls back to clearing
 * `attributes` and redacting `name` on error (never returning `null`).
 */
export function scrubServerSentrySpanForPrivacy<T>(span: T): T {
  try {
    return scrubSentrySpan(span);
  } catch {
    return redactFallbackSentrySpan(span);
  }
}

function wrapExpressHandlerForOptOut(handler: unknown): unknown {
  if (typeof handler !== 'function') return handler;
  if (handler.length === 4) {
    const errorHandler = handler as express.ErrorRequestHandler;
    return function optOutGatedSentryErrorHandler(
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) {
      if (isTelemetryOptOutRequest(req?.headers)) {
        return next(err);
      }
      return errorHandler(err, req, res, next);
    };
  }
  const requestHandler = handler as express.RequestHandler;
  return function optOutGatedSentryRequestHandler(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) {
    if (isTelemetryOptOutRequest(req?.headers)) {
      return next();
    }
    return requestHandler(req, res, next);
  };
}

function wrapExpressAppForOptOut(app: express.Express): express.Express {
  if (!app || typeof app.use !== 'function') return app;
  return new Proxy(app, {
    get(target, prop, receiver) {
      if (prop === 'use') {
        return (...args: unknown[]) => {
          const wrappedArgs = args.map((arg) =>
            Array.isArray(arg)
              ? arg.map((item) => wrapExpressHandlerForOptOut(item))
              : wrapExpressHandlerForOptOut(arg),
          );
          return (target.use as (...innerArgs: unknown[]) => unknown)(...wrappedArgs);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function extractSamplingContextHeaders(samplingContext: unknown): HeaderLookupMap | undefined {
  if (!samplingContext || typeof samplingContext !== 'object') {
    return undefined;
  }
  const candidate = samplingContext as {
    normalizedRequest?: { headers?: HeaderLookupMap };
    request?: { headers?: HeaderLookupMap };
  };
  return candidate.normalizedRequest?.headers ?? candidate.request?.headers;
}

function filterAndScrubServerSentryEvent<T>(event: T): T | null {
  try {
    const headers =
      event && typeof event === 'object'
        ? (event as { request?: { headers?: HeaderLookupMap } }).request?.headers
        : undefined;
    if (isTelemetryOptOutRequest(headers)) {
      return null;
    }
  } catch {
    return null;
  }
  return scrubServerSentryEventForPrivacy(event);
}

export function createServerSentryRuntime(
  config: ServerSentryConfig = {},
  sentryModule: ServerSentryModuleLike = Sentry,
): ServerSentryRuntime {
  const dsn = normalizeNonEmpty(config.dsn);
  if (!dsn) {
    return {
      enabled: false,
      setupExpressErrorHandler: () => {},
      captureException: () => {},
      flush: async () => {},
    };
  }

  const environment = normalizeNonEmpty(config.environment) ?? 'production';
  const release = normalizeNonEmpty(config.release);
  const tracesSampleRate =
    typeof config.tracesSampleRate === 'number' &&
    Number.isFinite(config.tracesSampleRate) &&
    config.tracesSampleRate >= 0 &&
    config.tracesSampleRate <= 1
      ? config.tracesSampleRate
      : environment === 'production'
        ? 0.1
        : 1.0;

  sentryModule.init({
    dsn,
    environment,
    ...(release ? { release } : {}),
    tracesSampler: (samplingContext) => {
      try {
        const headers = extractSamplingContextHeaders(samplingContext);
        if (isTelemetryOptOutRequest(headers)) {
          return 0;
        }
        return tracesSampleRate;
      } catch {
        return 0;
      }
    },
    sendDefaultPii: false,
    beforeSend: (event) => filterAndScrubServerSentryEvent(event),
    beforeSendTransaction: (event) => filterAndScrubServerSentryEvent(event),
    beforeSendSpan: (span) => scrubServerSentrySpanForPrivacy(span),
  });

  return {
    enabled: true,
    setupExpressErrorHandler: (app: express.Express) => {
      sentryModule.setupExpressErrorHandler(wrapExpressAppForOptOut(app));
    },
    captureException: (error: unknown, context?: ServerSentryCaptureContext) => {
      try {
        if (context) {
          sentryModule.captureException(error, context);
        } else {
          sentryModule.captureException(error);
        }
      } catch {
        // Never disrupt HTTP responses if Sentry capture throws
      }
    },
    flush: async (timeoutMs = 2000) => {
      try {
        await sentryModule.flush(timeoutMs);
      } catch {
        // Never block server shutdown if Sentry flush cannot reach the network
      }
    },
  };
}
