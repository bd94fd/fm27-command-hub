/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Runtime-agnostic Sentry event privacy scrubber shared by both the lazy
 * browser scrubber (`src/utils/sentryScrubber.ts`) and the Node.js server
 * observability module (`server/sentryObservability.ts`).
 */

import {
  isSensitiveKey,
  redactForLog,
  redactSensitiveText,
  sanitizeErrorPath,
  shouldOmitKey,
} from './errorRedaction.ts';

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
const STRIPPED_CONTEXT_KEYS: ReadonlySet<string> = new Set([
  'device',
  'os',
  'browser',
  'culture',
  'gpu',
  'client_os',
]);
const SPAN_STRIPPED_ATTRIBUTE_KEYS: ReadonlySet<string> = new Set([
  'http.query',
  'http.fragment',
  'url.query',
  'url.fragment',
  'user.ip_address',
  'client.address',
]);
const SPAN_STRIPPED_ATTRIBUTE_PREFIXES = ['http.request.header.', 'http.response.header.'] as const;
const SPAN_URL_DATA_KEYS: ReadonlySet<string> = new Set([
  'url',
  'http.url',
  'url.full',
  'http.target',
  'from',
  'to',
]);
const SAFE_SPAN_FALLBACK_KEYS = [
  'trace_id',
  'parent_span_id',
  'span_id',
  'start_timestamp',
  'end_timestamp',
  'status',
  'is_segment',
] as const;

function shouldStripSpanAttributeKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return (
    SPAN_STRIPPED_ATTRIBUTE_KEYS.has(normalized) ||
    SPAN_STRIPPED_ATTRIBUTE_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  );
}

function scrubSpanUrlAttributeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return sanitizeErrorPath(value, 300, '');
  }
  const attrObject = asRecord(value);
  if (attrObject && typeof attrObject.value === 'string') {
    const scrubbed = redactForLog(attrObject);
    const scrubbedRecord = asRecord(scrubbed);
    if (scrubbedRecord) {
      scrubbedRecord.value = sanitizeErrorPath(attrObject.value, 300, '');
      return scrubbedRecord;
    }
  }
  return redactForLog(value);
}

function scrubSpanAttributesRecord(raw: Record<string, unknown>): Record<string, unknown> {
  const scrubbed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (shouldStripSpanAttributeKey(key)) continue;
    if (SPAN_URL_DATA_KEYS.has(key.toLowerCase())) {
      scrubbed[key] = scrubSpanUrlAttributeValue(value);
    } else if (shouldOmitKey(key)) {
      scrubbed[key] = '[omitted]';
    } else if (isSensitiveKey(key)) {
      scrubbed[key] = '[redacted]';
    } else {
      scrubbed[key] = redactForLog(value);
    }
  }
  return scrubbed;
}

function scrubSpansList(entries: unknown[]): void {
  for (const entry of entries) {
    const span = asRecord(entry);
    if (!span) continue;
    if (typeof span.description === 'string') {
      span.description = sanitizeErrorPath(span.description, 300, '');
    }
    const dataRecord = asRecord(span.data);
    if (dataRecord) {
      span.data = scrubSpanAttributesRecord(dataRecord);
    } else if (span.data && typeof span.data === 'object') {
      span.data = redactForLog(span.data);
    }
  }
}

function isUiBreadcrumb(crumb: Record<string, unknown>): boolean {
  const category = typeof crumb.category === 'string' ? crumb.category.trim().toLowerCase() : '';
  if (category.startsWith('ui.')) return true;
  const type = typeof crumb.type === 'string' ? crumb.type.trim().toLowerCase() : '';
  return type === 'user';
}

function scrubBreadcrumbsList(entries: unknown[]): unknown[] {
  const kept: unknown[] = [];
  for (const entry of entries) {
    const crumb = asRecord(entry);
    if (!crumb) {
      kept.push(entry);
      continue;
    }
    if (isUiBreadcrumb(crumb)) continue;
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
    kept.push(entry);
  }
  return kept;
}

export function scrubSentryEventInPlace(record: Record<string, unknown>): void {
  scrubStrings(record, ['message'], 1200);
  if (typeof record.transaction === 'string') {
    record.transaction = sanitizeErrorPath(record.transaction, 300, '');
  }
  delete record.user;
  delete record.server_name;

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
          for (const urlKey of ['filename', 'abs_path'] as const) {
            if (typeof frame[urlKey] === 'string') {
              frame[urlKey] = sanitizeErrorPath(frame[urlKey], 500, '');
            }
          }
          scrubStrings(frame, ['function', 'context_line'], 500);
          if (frame.vars && typeof frame.vars === 'object') {
            frame.vars = redactForLog(frame.vars);
          }
        }
      }
    }
  }

  const tags = asRecord(record.tags);
  if (tags) {
    for (const key of Object.keys(tags)) {
      const value = tags[key];
      if (shouldOmitKey(key)) {
        tags[key] = '[omitted]';
      } else if (isSensitiveKey(key)) {
        tags[key] = '[redacted]';
      } else if (typeof value === 'string') {
        tags[key] = redactSensitiveText(value, 200);
      }
    }
  }

  const extra = asRecord(record.extra);
  if (extra) {
    record.extra = redactForLog(extra) as Record<string, unknown>;
  }

  if (Array.isArray(record.breadcrumbs)) {
    record.breadcrumbs = scrubBreadcrumbsList(record.breadcrumbs);
  } else {
    const breadcrumbsRecord = asRecord(record.breadcrumbs);
    if (breadcrumbsRecord && Array.isArray(breadcrumbsRecord.values)) {
      breadcrumbsRecord.values = scrubBreadcrumbsList(breadcrumbsRecord.values);
    }
  }

  if (Array.isArray(record.spans)) {
    scrubSpansList(record.spans);
  }

  const contexts = asRecord(record.contexts);
  if (contexts) {
    for (const key of Object.keys(contexts)) {
      const normalizedKey = key.toLowerCase();
      if (STRIPPED_CONTEXT_KEYS.has(normalizedKey)) {
        delete contexts[key];
        continue;
      }
      if (normalizedKey === 'trace') {
        const traceContext = asRecord(contexts[key]);
        if (traceContext) {
          if (typeof traceContext.description === 'string') {
            traceContext.description = sanitizeErrorPath(traceContext.description, 300, '');
          }
          const traceData = asRecord(traceContext.data);
          if (traceData) {
            traceContext.data = scrubSpanAttributesRecord(traceData);
          } else if (traceContext.data && typeof traceContext.data === 'object') {
            traceContext.data = redactForLog(traceContext.data);
          }
        }
        continue;
      }
      const contextValue = contexts[key];
      if (shouldOmitKey(key)) {
        contexts[key] = '[omitted]';
      } else if (isSensitiveKey(key)) {
        contexts[key] = '[redacted]';
      } else {
        contexts[key] = redactForLog(contextValue);
      }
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
    delete request.query_string;
    delete request.env;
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

/**
 * Fail-safe fallback for Sentry v11 `beforeSendSpan` callbacks, which must
 * return a valid `StreamedSpanJSON` object rather than `null` (returning `null`
 * or throwing causes `@sentry/core` to send the unmodified raw span).
 */
export function redactFallbackSentrySpan<T>(span: T): T {
  const record = asRecord(span);
  if (!record) return span;
  try {
    record.name = '[redacted]';
    record.attributes = {};
    if ('links' in record) {
      delete record.links;
    }
    return span;
  } catch {
    const safeCopy: Record<string, unknown> = {
      name: '[redacted]',
      attributes: {},
    };
    for (const key of SAFE_SPAN_FALLBACK_KEYS) {
      try {
        const value = record[key];
        if (value !== undefined) {
          safeCopy[key] = value;
        }
      } catch {
        // Ignore poisoned getters on metadata fields
      }
    }
    return safeCopy as T;
  }
}

/**
 * Scrubs a Sentry v11 `StreamedSpanJSON` object in place: sanitizes `name` and
 * URL attributes, strips query/fragment/IP/request-and-response-header attributes, redacts
 * remaining attribute values and link attributes, and falls back to clearing
 * `attributes` and redacting `name` if scrubbing throws.
 */
export function scrubSentrySpan<T>(span: T): T {
  const record = asRecord(span);
  if (!record) return span;
  try {
    if (typeof record.name === 'string') {
      record.name = sanitizeErrorPath(record.name, 300, '');
    }
    const attributes = asRecord(record.attributes);
    if (attributes) {
      record.attributes = scrubSpanAttributesRecord(attributes);
    } else if (record.attributes && typeof record.attributes === 'object') {
      record.attributes = {};
    }
    if (Array.isArray(record.links)) {
      for (const entry of record.links) {
        const link = asRecord(entry);
        if (!link) continue;
        const linkAttrs = asRecord(link.attributes);
        if (linkAttrs) {
          link.attributes = scrubSpanAttributesRecord(linkAttrs);
        }
      }
    }
    return span;
  } catch {
    return redactFallbackSentrySpan(span);
  }
}
