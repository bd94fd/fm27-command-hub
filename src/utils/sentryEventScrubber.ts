/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Runtime-agnostic Sentry event privacy scrubber shared by both the lazy
 * browser scrubber (`src/utils/sentryScrubber.ts`) and the Node.js server
 * observability module (`server/sentryObservability.ts`).
 */

import { redactForLog, redactSensitiveText, sanitizeErrorPath } from './errorRedaction.ts';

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

const BREADCRUMB_URL_DATA_KEYS = ['url', 'from', 'to'] as const;
const SPAN_QUERY_FRAGMENT_KEYS = [
  'http.query',
  'http.fragment',
  'url.query',
  'url.fragment',
] as const;
const SPAN_URL_DATA_KEYS = ['url', 'http.url', 'url.full', 'from', 'to'] as const;

function scrubSpansList(entries: unknown[]): void {
  for (const entry of entries) {
    const span = asRecord(entry);
    if (!span) continue;
    if (typeof span.description === 'string') {
      span.description = sanitizeErrorPath(span.description, 300, '');
    }
    if (span.data && typeof span.data === 'object') {
      const scrubbedData = redactForLog(span.data);
      const dataRecord = asRecord(scrubbedData);
      if (dataRecord) {
        for (const key of SPAN_QUERY_FRAGMENT_KEYS) {
          delete dataRecord[key];
        }
        for (const key of SPAN_URL_DATA_KEYS) {
          if (typeof dataRecord[key] === 'string') {
            dataRecord[key] = sanitizeErrorPath(dataRecord[key], 300, '');
          }
        }
      }
      span.data = scrubbedData;
    }
  }
}

function scrubBreadcrumbsList(entries: unknown[]): void {
  for (const entry of entries) {
    const crumb = asRecord(entry);
    if (!crumb) continue;
    scrubStrings(crumb, ['message'], 600);
    if (crumb.data && typeof crumb.data === 'object') {
      const scrubbedData = redactForLog(crumb.data);
      const dataRecord = asRecord(scrubbedData);
      if (dataRecord) {
        for (const key of BREADCRUMB_URL_DATA_KEYS) {
          if (typeof dataRecord[key] === 'string') {
            dataRecord[key] = sanitizeErrorPath(dataRecord[key], 300, '');
          }
        }
      }
      crumb.data = scrubbedData;
    }
  }
}

export function scrubSentryEventInPlace(record: Record<string, unknown>): void {
  scrubStrings(record, ['message'], 1200);
  if (typeof record.transaction === 'string') {
    record.transaction = sanitizeErrorPath(record.transaction, 300, '');
  }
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

  if (Array.isArray(record.spans)) {
    scrubSpansList(record.spans);
  }

  const request = asRecord(record.request);
  if (request) {
    if (typeof request.url === 'string') {
      request.url = sanitizeErrorPath(request.url, 300, '');
    }
    delete request.headers;
    delete request.cookies;
    delete request.data;
    delete request.query_string;
  }
}

/**
 * Scrubs a Sentry event record in place and fails closed (`null`) if scrubbing
 * throws. Non-record values are returned unchanged.
 */
export function scrubSentryEvent<T>(event: T): T | null {
  const record = asRecord(event);
  if (!record) return event;
  try {
    scrubSentryEventInPlace(record);
    return event;
  } catch {
    return null;
  }
}
