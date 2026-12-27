/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * First-party usage signals: which section was opened and which feature was
 * used. The payload is an allow-listed name plus an app version and a time.
 * There is no device id, session id, cookie, IP address, user agent, club,
 * player, save, prompt or file name. Events are batched in memory only.
 */

import { isShareLinkSession } from '../hooks/useShareSummary';
import {
  removeStorageKeysByPrefix,
  resolveDevicePreferenceStorage,
  resolveTabSessionStorage,
  type StorageLike,
  type TabStorageLike,
} from './browserStorage';
import { hubAuthFetch } from './hubAuth';
import { createBooleanPreferenceChannel } from './preferenceChannel';
import {
  USAGE_SIGNAL_VERSION,
  isUsageFeature,
  isUsageSection,
  isUsageTransport,
  type UsageFeature,
  type UsageSection,
  type UsageSignal,
  type UsageTransport,
} from '../types/usageSignals';

export const USAGE_PREFERENCE_STORAGE_KEY = 'fm27_usage_signals_v1';
export const RETURN_SIGNAL_STORAGE_KEY = 'fm27_return_signals_v1';
export const SESSION_STARTED_STORAGE_KEY = 'fm27_session_started_v1';
const POSTHOG_TAB_STORAGE_PREFIXES = ['ph_', '__ph_'] as const;
export const USAGE_ENDPOINT = '/api/fm27/usage';
export const USAGE_QUEUE_LIMIT = 20;

const FLUSH_DELAY_MS = 5_000;
const FLUSH_AT_COUNT = 10;

const APP_VERSION =
  (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
    ?.VITE_APP_VERSION || '1.0.0';

export type UsageStorage = StorageLike;

export type UsageSignalInput =
  | { name: 'section_view'; section: UsageSection }
  | { name: 'feature_open'; feature: UsageFeature; transport?: UsageTransport };

export type UsageSender = (events: UsageSignal[]) => Promise<boolean>;

export type UsageSignalTelemetryEvent = 'section_viewed' | 'feature_opened';

export type UsageSignalTelemetryProperties = {
  section?: UsageSection;
  feature?: UsageFeature;
  transport?: UsageTransport;
  app_version: string;
};

export type UsageSignalTelemetrySink = (
  event: UsageSignalTelemetryEvent,
  properties: UsageSignalTelemetryProperties,
) => void;

let currentSection: UsageSection | null = null;
let lastTrackedSection: UsageSection | null = null;
let queue: UsageSignal[] = [];
let pendingTelemetrySignals: UsageSignal[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let telemetrySink: UsageSignalTelemetrySink | null = null;
let usageEndpointUnavailable = false;
const preferenceChannel = createBooleanPreferenceChannel('fm27-usage-preference');

export function isUsageEndpointUnavailable(): boolean {
  return usageEndpointUnavailable;
}

export function hasPrivacyOptOutSignal(): boolean {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { globalPrivacyControl?: boolean; doNotTrack?: string })
      : null;
  const win = typeof window !== 'undefined' ? (window as Window & { doNotTrack?: string }) : null;
  return nav?.globalPrivacyControl === true || nav?.doNotTrack === '1' || win?.doNotTrack === '1';
}

export function clearTabAnalyticsStorage(
  tabStorage: TabStorageLike | null = resolveTabSessionStorage(),
): void {
  if (!tabStorage) return;
  try {
    tabStorage.removeItem(SESSION_STARTED_STORAGE_KEY);
  } catch {
    // Blocked or throwing tab storage must never interrupt privacy cleanup.
  }
  removeStorageKeysByPrefix(tabStorage, POSTHOG_TAB_STORAGE_PREFIXES);
}

export function clearReturnSignals(
  storage: UsageStorage | null = resolveDevicePreferenceStorage(),
): boolean {
  clearTabAnalyticsStorage();
  if (!storage) return true;
  try {
    storage.removeItem(RETURN_SIGNAL_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function isUsageSignalsEnabled(
  storage: UsageStorage | null = resolveDevicePreferenceStorage(),
): boolean {
  if (hasPrivacyOptOutSignal()) {
    clearReturnSignals(storage);
    return false;
  }
  if (!storage) return false;
  try {
    return storage.getItem(USAGE_PREFERENCE_STORAGE_KEY) !== 'off';
  } catch {
    return false;
  }
}

export function setUsageSignalsEnabled(
  enabled: boolean,
  storage: UsageStorage | null = resolveDevicePreferenceStorage(),
): void {
  try {
    storage?.setItem(USAGE_PREFERENCE_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // A blocked localStorage is treated as an opt-out on the next read.
  }
  lastTrackedSection = null;
  if (!enabled || hasPrivacyOptOutSignal()) {
    clearUsageSignalQueue();
    clearReturnSignals(storage);
  }
  preferenceChannel.emit(enabled);
}

export function subscribeUsageSignalsPreference(listener: () => void): () => void {
  return preferenceChannel.subscribe(listener);
}

export function getCurrentUsageSection(): UsageSection | null {
  return currentSection;
}

export function buildUsageSignal(input: UsageSignalInput): UsageSignal {
  const base = {
    v: USAGE_SIGNAL_VERSION,
    name: input.name,
    appVersion: APP_VERSION,
  } satisfies Pick<UsageSignal, 'v' | 'name' | 'appVersion'>;

  if (input.name === 'section_view') {
    return { ...base, section: input.section };
  }
  return {
    ...base,
    feature: input.feature,
    ...(input.transport ? { transport: input.transport } : {}),
  };
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushUsageSignals();
  }, FLUSH_DELAY_MS);
}

function enqueue(signal: UsageSignal): void {
  queue.push(signal);
  if (queue.length > USAGE_QUEUE_LIMIT) {
    queue.splice(0, queue.length - USAGE_QUEUE_LIMIT);
  }
  if (queue.length >= FLUSH_AT_COUNT) {
    void flushUsageSignals();
    return;
  }
  scheduleFlush();
}

function bufferPendingTelemetrySignal(signal: UsageSignal): void {
  pendingTelemetrySignals.push(signal);
  if (pendingTelemetrySignals.length > USAGE_QUEUE_LIMIT) {
    pendingTelemetrySignals.splice(0, pendingTelemetrySignals.length - USAGE_QUEUE_LIMIT);
  }
}

function isUsageTrackingBlocked(): boolean {
  return !isUsageSignalsEnabled() || isShareLinkSession();
}

export function registerUsageSignalTelemetrySink(
  sink: UsageSignalTelemetrySink | null,
): () => void {
  telemetrySink = sink;
  if (sink) {
    if (isUsageTrackingBlocked()) {
      pendingTelemetrySignals = [];
    } else if (pendingTelemetrySignals.length > 0) {
      const pending = pendingTelemetrySignals;
      pendingTelemetrySignals = [];
      for (const signal of pending) {
        if (isUsageTrackingBlocked() || telemetrySink !== sink) {
          if (isUsageTrackingBlocked()) pendingTelemetrySignals = [];
          break;
        }
        forwardSignalToTelemetrySink(signal);
      }
    }
  }
  return () => {
    if (telemetrySink === sink) {
      telemetrySink = null;
    }
  };
}

function forwardSignalToTelemetrySink(signal: UsageSignal): void {
  if (isUsageTrackingBlocked()) return;
  if (!telemetrySink) {
    bufferPendingTelemetrySignal(signal);
    return;
  }
  try {
    if (signal.name === 'section_view' && isUsageSection(signal.section)) {
      telemetrySink('section_viewed', {
        section: signal.section,
        app_version: signal.appVersion,
      });
      return;
    }
    if (signal.name === 'feature_open' && isUsageFeature(signal.feature)) {
      const properties: UsageSignalTelemetryProperties = {
        feature: signal.feature,
        app_version: signal.appVersion,
      };
      if (isUsageTransport(signal.transport)) {
        properties.transport = signal.transport;
      }
      telemetrySink('feature_opened', properties);
    }
  } catch {
    // Telemetry sink failures must never interrupt usage signal tracking.
  }
}

export function trackSectionView(section: UsageSection, options: { force?: boolean } = {}): void {
  currentSection = section;
  if (isUsageTrackingBlocked()) return;
  if (!options.force && lastTrackedSection === section) return;
  lastTrackedSection = section;
  const signal = buildUsageSignal({ name: 'section_view', section });
  enqueue(signal);
  forwardSignalToTelemetrySink(signal);
}

export function trackFeatureOpen(
  feature: UsageFeature,
  options: { transport?: UsageTransport; immediate?: boolean } = {},
): void {
  if (isUsageTrackingBlocked()) return;
  const signal = buildUsageSignal({ name: 'feature_open', feature, transport: options.transport });
  enqueue(signal);
  forwardSignalToTelemetrySink(signal);
  if (options.immediate) void flushUsageSignals();
}

export function takeQueuedUsageSignals(): UsageSignal[] {
  const batch = queue;
  queue = [];
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  return batch;
}

export function clearUsageSignalQueue(): void {
  queue = [];
  pendingTelemetrySignals = [];
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

export async function sendUsageSignals(events: UsageSignal[]): Promise<boolean> {
  if (
    usageEndpointUnavailable ||
    isUsageTrackingBlocked() ||
    events.length === 0 ||
    typeof window === 'undefined' ||
    typeof window.fetch !== 'function'
  ) {
    return false;
  }
  try {
    const response = await hubAuthFetch(
      USAGE_ENDPOINT,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events }),
        keepalive: true,
      },
      { fetchImpl: window.fetch.bind(window), promptOnUnauthorized: false },
    );
    if (response.status === 404) {
      usageEndpointUnavailable = true;
      return false;
    }
    return response.ok;
  } catch {
    return false;
  }
}

export async function flushUsageSignals(sender: UsageSender = sendUsageSignals): Promise<boolean> {
  if (isUsageTrackingBlocked()) {
    clearUsageSignalQueue();
    return false;
  }
  const batch = takeQueuedUsageSignals();
  if (batch.length === 0) return true;
  return sender(batch);
}

export function installUsageSignalLifecycle(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  if (!isUsageSignalsEnabled()) {
    clearUsageSignalQueue();
    clearReturnSignals();
  }

  const flushOnHide = () => {
    void flushUsageSignals();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flushOnHide();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === USAGE_PREFERENCE_STORAGE_KEY) {
      if (!isUsageSignalsEnabled(resolveDevicePreferenceStorage())) {
        clearUsageSignalQueue();
        clearReturnSignals();
      }
      preferenceChannel.notify();
    }
  };

  window.addEventListener('pagehide', flushOnHide);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener('pagehide', flushOnHide);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('storage', onStorage);
  };
}

export function resetUsageSignalStateForTests(): void {
  currentSection = null;
  lastTrackedSection = null;
  clearUsageSignalQueue();
  telemetrySink = null;
  usageEndpointUnavailable = false;
  preferenceChannel.clear();
}
