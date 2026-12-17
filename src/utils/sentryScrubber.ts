/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Defense-in-depth Sentry event scrubber loaded lazily alongside @sentry/react
 * so unconfigured or opted-out sessions pay zero initial bundle cost.
 */

import { redactForLog, redactSensitiveText, sanitizeErrorPath } from './errorRedaction';
import { isUsageSignalsEnabled } from './usageSignals';

function scrubStrings(obj: Record<string, unknown>, keys: readonly string[], max: number): void {
  for (const key of keys) {
    if (typeof obj[key] === 'string') obj[key] = redactSensitiveText(obj[key], max);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function scrubSentryEventInPlace(record: Record<string, unknown>): void {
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
          if (frame) scrubStrings(frame, ['filename', 'abs_path', 'function'], 500);
        }
      }
    }
  }

  const tags = asRecord(record.tags);
  if (tags) scrubStrings(tags, Object.keys(tags), 200);

  const extra = asRecord(record.extra);
  if (extra) record.extra = redactForLog(extra) as Record<string, unknown>;

  if (Array.isArray(record.breadcrumbs)) {
    for (const entry of record.breadcrumbs) {
      const crumb = asRecord(entry);
      if (!crumb) continue;
      scrubStrings(crumb, ['message'], 600);
      if (crumb.data && typeof crumb.data === 'object') crumb.data = redactForLog(crumb.data);
    }
  }

  const request = asRecord(record.request);
  if (request) {
    if (typeof request.url === 'string') request.url = sanitizeErrorPath(request.url, 300, '');
    delete request.headers;
    delete request.cookies;
  }
}

export function scrubSentryEventForPrivacy<T>(event: T): T | null {
  if (!isUsageSignalsEnabled()) return null;
  const record = asRecord(event);
  if (record) {
    try {
      scrubSentryEventInPlace(record);
    } catch {
      return null;
    }
  }
  return event;
}
