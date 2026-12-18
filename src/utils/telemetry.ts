/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Optional third-party client telemetry (Sentry error tracking & cookieless,
 * memory-only PostHog analytics). Both SDKs are dynamically imported only when
 * their public VITE_* environment variables are configured and usage signals
 * are enabled, keeping unconfigured or opted-out sessions at zero runtime
 * overhead and zero network calls.
 */

import {
  normalizeErrorDetails,
  redactSensitiveText,
  sanitizeErrorContext,
  sanitizeErrorPath,
} from './errorRedaction';
import { RESIZE_OBSERVER_LOOP_ERROR_PATTERNS } from './resizeObserverNoise';
import {
  isUsageSignalsEnabled,
  registerUsageSignalTelemetrySink,
  subscribeUsageSignalsPreference,
  USAGE_QUEUE_LIMIT,
} from './usageSignals';

export const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';
export const SENTRY_QUEUE_LIMIT = 10;

export interface TelemetryConfig {
  sentryDsn?: string;
  sentryEnvironment?: string;
  sentryRelease?: string;
  posthogKey?: string;
  posthogHost?: string;
}

export interface SentryInitOptions {
  dsn: string;
  environment?: string;
  release?: string;
  sendDefaultPii?: boolean;
  tracesSampleRate?: number;
  ignoreErrors?: Array<string | RegExp>;
  beforeSend?: <T>(event: T) => T | null;
  beforeSendTransaction?: <T>(event: T) => T | null;
}

export interface SentryCaptureContext {
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

export interface CaptureExceptionContext {
  scope?: string;
  mode?: string;
  component?: string;
  componentStack?: string;
  transport?: string;
  stage?: string;
  fileType?: string;
  [key: string]: unknown;
}

export interface SentryModuleLike {
  init: (options: SentryInitOptions) => unknown;
  captureException?: (exception: unknown, context?: SentryCaptureContext) => unknown;
}

export interface PostHogEventLike {
  event?: string;
  properties?: Record<string, unknown>;
}

export interface PostHogInitOptions {
  api_host: string;
  autocapture: boolean;
  capture_pageview: boolean;
  capture_pageleave: boolean;
  enable_heatmaps: boolean;
  disable_session_recording: boolean;
  persistence: 'memory';
  person_profiles: 'never';
  capture_exceptions: boolean;
  before_send?: <T extends PostHogEventLike>(event: T) => T | null;
}

export interface PostHogClientLike {
  init: (apiKey: string, options?: PostHogInitOptions) => unknown;
  capture?: (event: string, properties?: Record<string, unknown>) => unknown;
  opt_out_capturing?: () => unknown;
  opt_in_capturing?: () => unknown;
}

export interface TelemetryLoaders {
  loadSentry?: () => Promise<SentryModuleLike>;
  loadPostHog?: () => Promise<PostHogClientLike>;
}

export interface TelemetryInitResult {
  sentry: boolean;
  posthog: boolean;
}

interface QueuedTelemetryEvent {
  event: string;
  properties?: Record<string, unknown>;
}

interface QueuedSentryException {
  error: Error;
  context?: SentryCaptureContext;
}

let sentryInitialized = false;
let sentryInitializing = false;
let sentryUnavailable = false;
let sentryClient: SentryModuleLike | null = null;
let posthogInitialized = false;
let posthogInitializing = false;
let posthogUnavailable = false;
let posthogClient: PostHogClientLike | null = null;
let queuedEvents: QueuedTelemetryEvent[] = [];
let queuedExceptions: QueuedSentryException[] = [];
let pendingSentryInit: (() => void) | null = null;
let pendingPostHogInit: (() => void) | null = null;
let unsubscribePreferenceListener: (() => void) | null = null;
let unregisterUsageSignalBridge: (() => void) | null = null;

function clearQueuedEvents(): void {
  queuedEvents = [];
}

function clearQueuedExceptions(): void {
  queuedExceptions = [];
}

function filterSentryEventByPrivacy<T>(event: T): T | null {
  return isUsageSignalsEnabled() ? event : null;
}

function filterPostHogEventForPrivacy<T extends PostHogEventLike>(event: T): T | null {
  if (!isUsageSignalsEnabled()) return null;
  if (!event || typeof event !== 'object') return event;
  const props = event.properties;
  if (props && typeof props === 'object' && typeof props.$current_url === 'string') {
    return {
      ...event,
      properties: {
        ...props,
        $current_url: sanitizeErrorPath(props.$current_url, 300, ''),
      },
    };
  }
  return event;
}

function buildSanitizedSentryPayload(
  error: unknown,
  context?: CaptureExceptionContext,
): QueuedSentryException {
  const details = normalizeErrorDetails(error);
  const sanitizedError = new Error(details.message);
  sanitizedError.name = details.name;
  if (details.stack) sanitizedError.stack = details.stack;
  else delete sanitizedError.stack;

  const safeContext = sanitizeErrorContext(context);
  const tags: Record<string, string> = {};
  for (const [key, value] of Object.entries(safeContext)) {
    if (value !== null && value !== undefined) tags[key] = String(value);
  }

  const redactedStack =
    context && typeof context.componentStack === 'string'
      ? redactSensitiveText(context.componentStack, 4000).trim()
      : '';
  const extra = redactedStack ? { componentStack: redactedStack } : undefined;
  const hasTags = Object.keys(tags).length > 0;
  return {
    error: sanitizedError,
    context:
      hasTags || extra ? { ...(hasTags ? { tags } : {}), ...(extra ? { extra } : {}) } : undefined,
  };
}

function drainQueue<T>(items: T[], send: (item: T) => void, onOptOut: () => void): void {
  for (const item of items) {
    if (!isUsageSignalsEnabled()) {
      onOptOut();
      return;
    }
    try {
      send(item);
    } catch {
      // A single failing telemetry call must not block later items or init.
    }
  }
}

function flushQueuedExceptions(): void {
  const send = sentryClient?.captureException;
  if (!sentryInitialized || !send || queuedExceptions.length === 0) return;
  const pending = queuedExceptions;
  queuedExceptions = [];
  drainQueue(pending, (item) => send(item.error, item.context), clearQueuedExceptions);
}

function flushQueuedEvents(): void {
  const send = posthogClient?.capture;
  if (!posthogInitialized || !send || queuedEvents.length === 0) return;
  const pending = queuedEvents;
  queuedEvents = [];
  drainQueue(pending, (item) => send(item.event, item.properties), clearQueuedEvents);
}

function syncPrivacyPreference(): void {
  const allowed = isUsageSignalsEnabled();
  if (!allowed) {
    clearQueuedEvents();
    clearQueuedExceptions();
    if (posthogClient) {
      try {
        posthogClient.opt_out_capturing?.();
      } catch {
        // Opt-out sync must never interrupt the user's preference change.
      }
    }
    return;
  }

  if (pendingSentryInit) {
    pendingSentryInit();
  }

  if (posthogInitialized && posthogClient) {
    try {
      posthogClient.opt_in_capturing?.();
    } catch {
      // Opt-in sync must never interrupt the user's preference change.
    }
    return;
  }

  if (pendingPostHogInit) {
    pendingPostHogInit();
  }
}

function ensurePreferenceSubscription(): void {
  if (unsubscribePreferenceListener) return;
  unsubscribePreferenceListener = subscribeUsageSignalsPreference(() => {
    syncPrivacyPreference();
  });
}

/**
 * Bridge first-party usage signals (`section_view` / `feature_open`) into the
 * PostHog event stream via a one-way registered sink, avoiding a circular
 * import between `telemetry.ts` and `usageSignals.ts`.
 */
export function installUsageSignalTelemetryBridge(): () => void {
  if (!unregisterUsageSignalBridge) {
    unregisterUsageSignalBridge = registerUsageSignalTelemetrySink((event, properties) => {
      captureEvent(event, properties);
    });
  }
  return () => {
    unregisterUsageSignalBridge?.();
    unregisterUsageSignalBridge = null;
  };
}

/**
 * Capture a sanitized client exception in Sentry. Gated on
 * `isUsageSignalsEnabled()`, buffers up to SENTRY_QUEUE_LIMIT exceptions in
 * memory while deferred Sentry initialization completes, and discards buffered
 * items immediately on opt-out or when Sentry is unconfigured.
 */
export function captureException(error: unknown, context?: CaptureExceptionContext): void {
  if (!isUsageSignalsEnabled()) return;
  if (!sentryInitialized) {
    if (sentryUnavailable) return;
    ensurePreferenceSubscription();
    const payload = buildSanitizedSentryPayload(error, context);
    queuedExceptions.push(payload);
    if (queuedExceptions.length > SENTRY_QUEUE_LIMIT) {
      queuedExceptions.splice(0, queuedExceptions.length - SENTRY_QUEUE_LIMIT);
    }
    return;
  }
  if (!sentryClient?.captureException) return;
  try {
    const payload = buildSanitizedSentryPayload(error, context);
    sentryClient.captureException(payload.error, payload.context);
  } catch {
    // Error reporting must never interrupt error boundary recovery or file import fallbacks.
  }
}

/**
 * Capture a product-analytics event. Buffers up to USAGE_QUEUE_LIMIT events in
 * memory while PostHog initialization is deferred, and drops or clears events
 * immediately when usage signals are disabled or PostHog is unconfigured.
 */
export function captureEvent(event: string, properties?: Record<string, unknown>): void {
  if (!isUsageSignalsEnabled()) return;
  if (!posthogInitialized) {
    if (posthogUnavailable) return;
    ensurePreferenceSubscription();
    queuedEvents.push({
      event,
      properties: properties ? { ...properties } : undefined,
    });
    if (queuedEvents.length > USAGE_QUEUE_LIMIT) {
      queuedEvents.splice(0, queuedEvents.length - USAGE_QUEUE_LIMIT);
    }
    return;
  }
  if (!posthogClient?.capture) return;
  try {
    posthogClient.capture(event, properties);
  } catch {
    // Analytics must never interrupt the user's action.
  }
}

export function normalizeEnvValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveSentryTracesSampleRate(environment?: string): number {
  return environment === 'production' ? 0.1 : 1.0;
}

async function initSentryIfConfigured(
  config: TelemetryConfig,
  loadSentry?: () => Promise<SentryModuleLike>,
): Promise<boolean> {
  if (sentryInitialized || sentryInitializing) return false;
  const dsn = normalizeEnvValue(config.sentryDsn);
  if (!dsn) {
    sentryUnavailable = true;
    clearQueuedExceptions();
    return false;
  }
  if (!loadSentry) return false;
  ensurePreferenceSubscription();
  if (!isUsageSignalsEnabled()) {
    clearQueuedExceptions();
    pendingSentryInit = () => {
      void initSentryIfConfigured(config, loadSentry);
    };
    return false;
  }
  sentryInitializing = true;
  try {
    const [{ scrubSentryEventForPrivacy }, sentry] = await Promise.all([
      import('./sentryScrubber'),
      loadSentry(),
    ]);
    if (!isUsageSignalsEnabled()) {
      clearQueuedExceptions();
      pendingSentryInit = () => {
        void initSentryIfConfigured(config, loadSentry);
      };
      return false;
    }
    const environment = normalizeEnvValue(config.sentryEnvironment);
    const release = normalizeEnvValue(config.sentryRelease);
    sentry.init({
      dsn,
      ...(environment ? { environment } : {}),
      ...(release ? { release } : {}),
      tracesSampleRate: resolveSentryTracesSampleRate(environment),
      sendDefaultPii: false,
      ignoreErrors: [...RESIZE_OBSERVER_LOOP_ERROR_PATTERNS],
      beforeSend: scrubSentryEventForPrivacy,
      beforeSendTransaction: filterSentryEventByPrivacy,
    });
    sentryClient = sentry;
    sentryInitialized = true;
    pendingSentryInit = null;
    flushQueuedExceptions();
    return true;
  } catch {
    clearQueuedExceptions();
    return false;
  } finally {
    sentryInitializing = false;
  }
}

async function initPostHogIfConfigured(
  config: TelemetryConfig,
  loadPostHog?: () => Promise<PostHogClientLike>,
): Promise<boolean> {
  if (posthogInitialized || posthogInitializing) return false;
  const key = normalizeEnvValue(config.posthogKey);
  if (!key) {
    posthogUnavailable = true;
    clearQueuedEvents();
    return false;
  }
  if (!loadPostHog) return false;
  ensurePreferenceSubscription();
  if (!isUsageSignalsEnabled()) {
    clearQueuedEvents();
    pendingPostHogInit = () => {
      void initPostHogIfConfigured(config, loadPostHog);
    };
    return false;
  }
  posthogInitializing = true;
  try {
    const posthog = await loadPostHog();
    if (!isUsageSignalsEnabled()) {
      clearQueuedEvents();
      pendingPostHogInit = () => {
        void initPostHogIfConfigured(config, loadPostHog);
      };
      return false;
    }
    const apiHost = normalizeEnvValue(config.posthogHost) ?? DEFAULT_POSTHOG_HOST;
    posthog.init(key, {
      api_host: apiHost,
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      enable_heatmaps: false,
      disable_session_recording: true,
      persistence: 'memory',
      person_profiles: 'never',
      // Product analytics only; Sentry and /api/fm27/client-error handle scrubbed error reporting.
      capture_exceptions: false,
      before_send: filterPostHogEventForPrivacy,
    });
    posthogClient = posthog;
    posthogInitialized = true;
    pendingPostHogInit = null;
    flushQueuedEvents();
    return true;
  } catch {
    clearQueuedEvents();
    return false;
  } finally {
    posthogInitializing = false;
  }
}

export async function initTelemetry(
  config: TelemetryConfig,
  loaders: TelemetryLoaders,
): Promise<TelemetryInitResult> {
  const [sentry, posthog] = await Promise.all([
    initSentryIfConfigured(config, loaders.loadSentry),
    initPostHogIfConfigured(config, loaders.loadPostHog),
  ]);
  return { sentry, posthog };
}

export async function initClientTelemetry(): Promise<TelemetryInitResult> {
  const hasEnv = typeof import.meta.env !== 'undefined';
  const sentryDsn =
    hasEnv && import.meta.env.VITE_SENTRY_DSN
      ? normalizeEnvValue(import.meta.env.VITE_SENTRY_DSN)
      : undefined;
  const posthogKey =
    hasEnv && import.meta.env.VITE_POSTHOG_KEY
      ? normalizeEnvValue(import.meta.env.VITE_POSTHOG_KEY)
      : undefined;

  if (!sentryDsn) {
    sentryUnavailable = true;
    clearQueuedExceptions();
  }

  if (!posthogKey) {
    posthogUnavailable = true;
    clearQueuedEvents();
  }

  if (!sentryDsn && !posthogKey) {
    return { sentry: false, posthog: false };
  }

  const config: TelemetryConfig = {
    sentryDsn,
    sentryEnvironment: hasEnv ? normalizeEnvValue(import.meta.env.MODE) : undefined,
    sentryRelease: hasEnv ? normalizeEnvValue(import.meta.env.VITE_APP_VERSION) : undefined,
    posthogKey,
    posthogHost: hasEnv ? normalizeEnvValue(import.meta.env.VITE_POSTHOG_HOST) : undefined,
  };

  const loaders: TelemetryLoaders = {};
  if (hasEnv && import.meta.env.VITE_SENTRY_DSN) {
    loaders.loadSentry = async () => {
      const {
        init,
        browserTracingIntegration,
        captureException: sentryCaptureException,
      } = await import('@sentry/react');
      return {
        init: (options) =>
          init({
            ...options,
            integrations: [browserTracingIntegration()],
          }),
        captureException: (exception, context) => sentryCaptureException(exception, context),
      };
    };
  }
  if (hasEnv && import.meta.env.VITE_POSTHOG_KEY) {
    loaders.loadPostHog = async () => {
      const mod = await import('posthog-js/dist/module.no-external');
      return mod.default;
    };
  }

  return initTelemetry(config, loaders);
}

export function resetTelemetryStateForTests(): void {
  sentryInitialized = false;
  sentryInitializing = false;
  sentryUnavailable = false;
  sentryClient = null;
  posthogInitialized = false;
  posthogInitializing = false;
  posthogUnavailable = false;
  posthogClient = null;
  clearQueuedEvents();
  clearQueuedExceptions();
  pendingSentryInit = null;
  pendingPostHogInit = null;
  unsubscribePreferenceListener?.();
  unsubscribePreferenceListener = null;
  unregisterUsageSignalBridge?.();
  unregisterUsageSignalBridge = null;
}
