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
  safeText,
  sanitizeErrorContext,
} from '../src/utils/errorRedaction.ts';

export interface ErrorDetails {
  name: string;
  message: string;
  stack?: string;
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
  userAgent?: string;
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

function requestPath(value: unknown): string {
  return safeText(value, 240).split(/[?#]/)[0] || '/';
}

export function buildServerErrorEvent(input: ServerErrorInput): ServerErrorEvent {
  return {
    type: 'server',
    requestId: input.requestId || randomUUID(),
    createdAtIso: new Date().toISOString(),
    appVersion: process.env.npm_package_version || 'unknown',
    method: safeText(input.method, 16) || 'UNKNOWN',
    path: requestPath(input.path),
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
    appVersion: safeText(app.version, 40) || 'unknown',
    method: safeText(meta.method, 16) || 'POST',
    path: requestPath(meta.path || '/api/fm27/client-error'),
    scope: safeText(record.scope, 80) || 'unknown',
    route: requestPath(record.route),
    userAgent: safeText(record.userAgent, 300),
    error: normalizeErrorDetails(record.error),
    ...(context ? { context } : {}),
  };
}

export function logServerError(event: ServerErrorEvent): void {
  console.error(`[FM27 ${event.type} error]`, JSON.stringify(event));
}
