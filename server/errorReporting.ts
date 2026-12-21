/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Structured server-side error events. The server never logs request bodies,
 * save payloads, prompts or API keys. Client reports are re-redacted here even
 * though the browser already sanitised them.
 */

import { randomUUID } from 'node:crypto';
import {
  normalizeErrorDetails,
  redactForLog,
  sanitizeErrorContext,
  sanitizeErrorPath,
  sanitizeErrorText,
  type SanitizedErrorDetails,
} from '../src/utils/errorRedaction.ts';
import type { ServerSentrySink } from './sentryObservability.ts';

export type ErrorDetails = SanitizedErrorDetails;

export interface LogServerErrorOptions {
  sentryRuntime?: ServerSentrySink | null;
  skipSentry?: boolean;
  /** Explicitly opt in upstream Gemini HTTP 429 quota failures for Sentry alerting. */
  captureUpstreamQuota429?: boolean;
}

let activeServerSentryRuntime: ServerSentrySink | null = null;

export function setServerSentryRuntime(runtime: ServerSentrySink | null): void {
  activeServerSentryRuntime = runtime;
}

export function getServerSentryRuntime(): ServerSentrySink | null {
  return activeServerSentryRuntime;
}

export interface ServerErrorEvent {
  type: 'server' | 'client';
  requestId: string;
  createdAtIso: string;
  appVersion: string;
  method: string;
  path: string;
  status?: number;
  durationMs?: number;
  scope?: string;
  route?: string;
  error: ErrorDetails;
  context?: Record<string, unknown>;
}

interface ServerErrorInput {
  requestId?: string;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
  error: unknown;
  context?: Record<string, unknown>;
}

interface ClientErrorMeta {
  requestId?: string;
  method?: string;
  path?: string;
}

export function buildServerErrorEvent(input: ServerErrorInput): ServerErrorEvent {
  return {
    type: 'server',
    requestId: input.requestId || randomUUID(),
    createdAtIso: new Date().toISOString(),
    appVersion: process.env.npm_package_version || 'unknown',
    method: sanitizeErrorText(input.method, 16) || 'UNKNOWN',
    path: sanitizeErrorPath(input.path, 240, '/'),
    ...(typeof input.status === 'number' ? { status: input.status } : {}),
    ...(typeof input.durationMs === 'number'
      ? { durationMs: Math.max(0, Math.round(input.durationMs)) }
      : {}),
    error: normalizeErrorDetails(input.error),
    ...(input.context ? { context: redactForLog(input.context) as Record<string, unknown> } : {}),
  };
}

export function buildClientErrorEvent(
  report: unknown,
  meta: ClientErrorMeta = {},
): ServerErrorEvent {
  const record = report && typeof report === 'object' ? (report as Record<string, unknown>) : {};
  const app =
    record.app && typeof record.app === 'object' ? (record.app as Record<string, unknown>) : {};
  const sanitizedContext = record.context ? sanitizeErrorContext(record.context) : undefined;
  const context =
    sanitizedContext && Object.keys(sanitizedContext).length > 0 ? sanitizedContext : undefined;

  return {
    type: 'client',
    requestId: meta.requestId || randomUUID(),
    createdAtIso: new Date().toISOString(),
    appVersion: sanitizeErrorText(app.version, 40) || 'unknown',
    method: sanitizeErrorText(meta.method, 16) || 'POST',
    path: sanitizeErrorPath(meta.path || '/api/fm27/client-error', 240, '/'),
    scope: sanitizeErrorText(record.scope, 80) || 'unknown',
    route: sanitizeErrorPath(record.route, 240, '/'),
    error: normalizeErrorDetails(record.error),
    ...(context ? { context } : {}),
  };
}

function buildSentryExceptionFromEvent(event: ServerErrorEvent): Error {
  const err = new Error(sanitizeErrorText(event.error.message, 1200) || 'Server error.');
  err.name = sanitizeErrorText(event.error.name, 80) || 'Error';
  if (event.error.stack) {
    err.stack = sanitizeErrorText(event.error.stack, 6000);
  } else {
    delete err.stack;
  }
  return err;
}

function buildAllowlistedSentryTags(event: ServerErrorEvent): Record<string, string> {
  const tags: Record<string, string> = {};
  const requestId = sanitizeErrorText(event.requestId, 120);
  if (requestId) tags.requestId = requestId;
  const route = sanitizeErrorPath(event.route || event.path, 240, '/');
  if (route) tags.route = route;
  const method = sanitizeErrorText(event.method, 16);
  if (method) tags.method = method;
  if (typeof event.status === 'number' && Number.isFinite(event.status)) {
    tags.status = String(Math.trunc(event.status));
  }
  const rawScope =
    event.scope ?? (typeof event.context?.scope === 'string' ? event.context.scope : undefined);
  const scope = sanitizeErrorText(rawScope, 80);
  if (scope) tags.scope = scope;
  return tags;
}

export function logServerError(event: ServerErrorEvent, options?: LogServerErrorOptions): void {
  console.error(`[FM27 ${event.type} error]`, JSON.stringify(event));
  if (options?.skipSentry) return;
  if (event.type !== 'server') return;
  const isAllowedUpstream429 = event.status === 429 && options?.captureUpstreamQuota429 === true;
  if (typeof event.status !== 'number' || (event.status < 500 && !isAllowedUpstream429)) return;
  const runtime =
    options && 'sentryRuntime' in options ? options.sentryRuntime : activeServerSentryRuntime;
  if (!runtime?.enabled) return;
  try {
    runtime.captureException(buildSentryExceptionFromEvent(event), {
      tags: buildAllowlistedSentryTags(event),
    });
  } catch {
    // Never allow Sentry forwarding failures to disrupt logging or HTTP responses
  }
}
