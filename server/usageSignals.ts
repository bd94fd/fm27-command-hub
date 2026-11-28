/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Server-side usage signals. The browser sends allow-listed names only; every
 * value is validated again here and anything else is dropped. No club, player,
 * save, prompt, file, IP address, user agent or request id is attached.
 */

import {
  USAGE_SIGNAL_VERSION,
  isUsageFeature,
  isUsageSection,
  isUsageTransport,
  type UsageFeature,
  type UsageSection,
  type UsageSignalName,
  type UsageTransport,
} from '../src/types/usageSignals.ts';

export interface UsageEvent {
  type: 'usage';
  v: typeof USAGE_SIGNAL_VERSION;
  name: UsageSignalName;
  section?: UsageSection;
  feature?: UsageFeature;
  transport?: UsageTransport;
  receivedAtIso: string;
  appVersion: string;
}

export interface UsageSummary {
  startedAtIso: string;
  total: number;
  byName: Record<string, number>;
  bySection: Record<string, number>;
  byFeature: Record<string, number>;
  byTransport: Record<string, number>;
}

interface UsageCounters {
  startedAtIso: string;
  total: number;
  byName: Record<string, number>;
  bySection: Record<string, number>;
  byFeature: Record<string, number>;
  byTransport: Record<string, number>;
}

const counters: UsageCounters = {
  startedAtIso: new Date().toISOString(),
  total: 0,
  byName: {},
  bySection: {},
  byFeature: {},
  byTransport: {},
};

function safeAppVersion(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const trimmed = value.trim();
  return /^[0-9A-Za-z._-]{1,40}$/.test(trimmed) ? trimmed : 'unknown';
}

function increment(bucket: Record<string, number>, key: string): void {
  bucket[key] = (bucket[key] ?? 0) + 1;
}

export function sanitizeUsageEvent(
  input: unknown,
  receivedAt: Date = new Date(),
): UsageEvent | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  if (record.v !== USAGE_SIGNAL_VERSION) return null;

  const name = record.name;
  if (name !== 'section_view' && name !== 'feature_open') return null;

  const event: UsageEvent = {
    type: 'usage',
    v: USAGE_SIGNAL_VERSION,
    name,
    receivedAtIso: receivedAt.toISOString(),
    appVersion: safeAppVersion(record.appVersion),
  };

  if (name === 'section_view') {
    if (!isUsageSection(record.section)) return null;
    event.section = record.section;
    return event;
  }

  if (!isUsageFeature(record.feature)) return null;
  event.feature = record.feature;
  if (record.transport !== undefined) {
    if (!isUsageTransport(record.transport)) return null;
    event.transport = record.transport;
  }
  return event;
}

export function recordUsageEvent(event: UsageEvent, log = true): void {
  counters.total += 1;
  increment(counters.byName, event.name);
  if (event.section) increment(counters.bySection, event.section);
  if (event.feature) increment(counters.byFeature, event.feature);
  if (event.transport) increment(counters.byTransport, event.transport);
  if (log) console.info('[FM27 usage]', JSON.stringify(event));
}

export function getUsageSummary(): UsageSummary {
  return {
    startedAtIso: counters.startedAtIso,
    total: counters.total,
    byName: { ...counters.byName },
    bySection: { ...counters.bySection },
    byFeature: { ...counters.byFeature },
    byTransport: { ...counters.byTransport },
  };
}

export function resetUsageCountersForTests(): void {
  counters.startedAtIso = new Date().toISOString();
  counters.total = 0;
  counters.byName = {};
  counters.bySection = {};
  counters.byFeature = {};
  counters.byTransport = {};
}
