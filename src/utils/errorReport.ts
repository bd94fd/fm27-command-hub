/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Client-side error reports for user support. Reports are local-first and
 * intentionally small: no save file, player/staff records, prompts, images or
 * API keys. The same redaction is applied again on the server before logging.
 */

import { hubAuthFetch } from './hubAuth';
import {
  normalizeErrorDetails,
  sanitizeErrorContext,
  sanitizeErrorPath,
  sanitizeErrorText,
  type SafeErrorContextValue,
  type SanitizedErrorDetails,
} from './errorRedaction.ts';
import { parseShareToken } from '../hooks/useShareSummary.ts';
import { isBenignResizeObserverError } from './resizeObserverNoise.ts';
import { getCurrentUsageSection, isUsageSignalsEnabled } from './usageSignals.ts';

export const ERROR_REPORT_VERSION = 1;

const APP_VERSION =
  (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
    ?.VITE_APP_VERSION || '1.0.0';

export type ErrorReportError = SanitizedErrorDetails;

export interface ErrorReport {
  reportVersion: number;
  createdAtIso: string;
  app: {
    name: string;
    version: string;
  };
  scope: string;
  route: string;
  userAgent: string;
  error: ErrorReportError;
  context: Record<string, SafeErrorContextValue>;
}

export interface BuildErrorReportInput {
  error: unknown;
  scope: string;
  context?: Record<string, unknown>;
  route?: string;
  userAgent?: string;
}

declare global {
  interface Window {
    __FM27_LAST_ERROR_REPORT__?: ErrorReport;
  }
}

let lastReport: ErrorReport | null = null;
let clientErrorEndpointUnavailable = false;

export function isClientErrorEndpointUnavailable(): boolean {
  return clientErrorEndpointUnavailable;
}

export function resetErrorReportStateForTests(): void {
  clearLastErrorReport();
  clientErrorEndpointUnavailable = false;
}

function currentRoute(): string {
  if (typeof window === 'undefined') return '';
  return window.location?.pathname || '';
}

function currentUserAgent(): string {
  if (typeof navigator === 'undefined') return '';
  return navigator.userAgent || '';
}

export function buildErrorReport(input: BuildErrorReportInput): ErrorReport {
  const context = sanitizeErrorContext(input.context);
  const tab = getCurrentUsageSection();
  if (tab && !('tab' in context)) context.tab = tab;
  return {
    reportVersion: ERROR_REPORT_VERSION,
    createdAtIso: new Date().toISOString(),
    app: {
      name: 'fm27-command-hub',
      version: APP_VERSION,
    },
    scope: sanitizeErrorText(input.scope, 80) || 'unknown',
    route: sanitizeErrorPath(input.route ?? currentRoute(), 200, ''),
    userAgent: sanitizeErrorText(input.userAgent ?? currentUserAgent(), 300),
    error: normalizeErrorDetails(input.error),
    context,
  };
}

export function formatErrorReport(report: ErrorReport): string {
  const lines = [
    'FM27 Command Hub error report',
    `Created: ${report.createdAtIso}`,
    `App: ${report.app.name} ${report.app.version}`,
    `Scope: ${report.scope}`,
    `Route: ${report.route || '--'}`,
    `Browser: ${report.userAgent || '--'}`,
    '',
    `Error: ${report.error.name}: ${report.error.message}`,
  ];

  const contextEntries = Object.entries(report.context);
  if (contextEntries.length > 0) {
    lines.push('', 'Context:');
    for (const [key, value] of contextEntries) {
      lines.push(`  ${key}: ${String(value)}`);
    }
  }

  if (report.error.stack) {
    lines.push('', 'Stack:', report.error.stack);
  }

  lines.push(
    '',
    'This report excludes save files, player/staff records, prompts, images and API keys.',
  );

  return lines.join('\n');
}

export function rememberLastErrorReport(report: ErrorReport): void {
  lastReport = report;
  if (typeof window !== 'undefined') {
    window.__FM27_LAST_ERROR_REPORT__ = report;
  }
}

export function getLastErrorReport(): ErrorReport | null {
  if (lastReport) return lastReport;
  if (typeof window !== 'undefined' && window.__FM27_LAST_ERROR_REPORT__) {
    return window.__FM27_LAST_ERROR_REPORT__;
  }
  return null;
}

export function clearLastErrorReport(): void {
  lastReport = null;
  if (typeof window !== 'undefined') {
    delete window.__FM27_LAST_ERROR_REPORT__;
  }
}

export type OutboundErrorReport = Omit<ErrorReport, 'createdAtIso' | 'userAgent'>;

export function buildOutboundErrorReport(report: ErrorReport): OutboundErrorReport {
  return {
    reportVersion: report.reportVersion,
    app: report.app,
    scope: report.scope,
    route: report.route,
    error: report.error,
    context: report.context,
  };
}

export async function sendErrorReport(report: ErrorReport): Promise<boolean> {
  if (
    clientErrorEndpointUnavailable ||
    typeof window === 'undefined' ||
    typeof window.fetch !== 'function'
  ) {
    return false;
  }
  if (parseShareToken(window.location?.search ?? '')) {
    return false;
  }
  if (!isUsageSignalsEnabled()) {
    return false;
  }
  const outboundReport = buildOutboundErrorReport(report);
  try {
    const response = await hubAuthFetch(
      '/api/fm27/client-error',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ report: outboundReport }),
        keepalive: true,
      },
      { fetchImpl: window.fetch.bind(window), promptOnUnauthorized: false },
    );
    if (response.status === 404) {
      clientErrorEndpointUnavailable = true;
      return false;
    }
    return response.ok;
  } catch {
    return false;
  }
}

export async function copyErrorReport(report: ErrorReport): Promise<boolean> {
  const { copyTextToClipboard } = await import('./reportDelivery');
  return copyTextToClipboard(formatErrorReport(report));
}

export function installGlobalErrorReporting(): () => void {
  if (typeof window === 'undefined') return () => {};

  const recent = new Map<string, number>();
  const reportOnce = (scope: string, error: unknown) => {
    const report = buildErrorReport({ error, scope });
    const dedupeKey = `${report.error.name}:${report.error.message}:${report.error.stack || ''}`;
    const now = Date.now();
    const last = recent.get(dedupeKey) ?? 0;
    if (now - last < 5000) return;
    recent.set(dedupeKey, now);
    rememberLastErrorReport(report);
    console.warn(`[FM27 ${scope}]`, report.error.message);
    void sendErrorReport(report);
    void import('./telemetry.ts')
      .then(({ captureException }) => {
        captureException(error, { scope });
      })
      .catch(() => {});
  };

  const onError = (event: ErrorEvent) => {
    const error = event.error ?? event.message;
    if (isBenignResizeObserverError(error) || isBenignResizeObserverError(event.message)) {
      return;
    }
    reportOnce('window.error', error);
  };
  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    reportOnce('unhandledrejection', event.reason);
  };

  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
  };
}
