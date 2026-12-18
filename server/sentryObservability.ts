import * as Sentry from '@sentry/node';
import type express from 'express';
import {
  redactForLog,
  redactSensitiveText,
  sanitizeErrorPath,
} from '../src/utils/errorRedaction.ts';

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
    tracesSampleRate: number;
    sendDefaultPii: boolean;
    beforeSend?: (event: Sentry.ErrorEvent, hint: Sentry.EventHint) => Sentry.ErrorEvent | null;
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function scrubStrings(obj: Record<string, unknown>, keys: readonly string[], max: number): void {
  for (const key of keys) {
    if (typeof obj[key] === 'string') {
      obj[key] = redactSensitiveText(obj[key], max);
    }
  }
}

function scrubBreadcrumbsList(entries: unknown[]): void {
  for (const entry of entries) {
    const crumb = asRecord(entry);
    if (!crumb) continue;
    scrubStrings(crumb, ['message'], 600);
    if (crumb.data && typeof crumb.data === 'object') {
      crumb.data = redactForLog(crumb.data);
    }
  }
}

function scrubServerSentryEventInPlace(record: Record<string, unknown>): void {
  scrubStrings(record, ['message'], 1200);
  delete record.user;

  const exceptionValues = asRecord(record.exception)?.values;
  if (Array.isArray(exceptionValues)) {
    for (const entry of exceptionValues) {
      const item = asRecord(entry);
      if (!item) continue;
      scrubStrings(item, ['type'], 80);
      scrubStrings(item, ['value'], 1200);
      const frames = asRecord(item.stacktrace)?.frames;
      if (Array.isArray(frames)) {
        for (const f of frames) {
          const frame = asRecord(f);
          if (!frame) continue;
          scrubStrings(frame, ['filename', 'abs_path', 'function', 'context_line'], 500);
          if (frame.vars && typeof frame.vars === 'object') {
            frame.vars = redactForLog(frame.vars);
          }
        }
      }
    }
  }

  const tags = asRecord(record.tags);
  if (tags) {
    scrubStrings(tags, Object.keys(tags), 200);
  }

  const extra = asRecord(record.extra);
  if (extra) {
    record.extra = redactForLog(extra) as Record<string, unknown>;
  }

  if (Array.isArray(record.breadcrumbs)) {
    scrubBreadcrumbsList(record.breadcrumbs);
  } else {
    const breadcrumbValues = asRecord(record.breadcrumbs)?.values;
    if (Array.isArray(breadcrumbValues)) {
      scrubBreadcrumbsList(breadcrumbValues);
    }
  }

  const request = asRecord(record.request);
  if (request) {
    if (typeof request.url === 'string') {
      request.url = sanitizeErrorPath(request.url, 300, '');
    }
    delete request.headers;
    delete request.cookies;
    delete request.data;
  }
}

/**
 * Defense-in-depth server Sentry `beforeSend` privacy scrubber.
 * Strips user and sensitive HTTP request payloads, redacts secrets/PII/save
 * filenames across event fields, and fails closed (`null`) if scrubbing throws.
 */
export function scrubServerSentryEventForPrivacy<T>(event: T): T | null {
  const record = asRecord(event);
  if (!record) return event;
  try {
    scrubServerSentryEventInPlace(record);
    return event;
  } catch {
    return null;
  }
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
    tracesSampleRate,
    sendDefaultPii: false,
    beforeSend: (event) => scrubServerSentryEventForPrivacy(event),
  });

  return {
    enabled: true,
    setupExpressErrorHandler: (app: express.Express) => {
      sentryModule.setupExpressErrorHandler(app);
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
