/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R989: Lazy Sentry + PostHog initialization runtime loaded only when
 * `initTelemetry` runs with a configured DSN or PostHog key. Kept in
 * `lazy-error-recovery` alongside the privacy scrubbers and event catalog so
 * cold-start hub boot does not ship SDK initialization wiring.
 */

import { normalizeErrorDetails, redactSensitiveText, sanitizeErrorContext } from './errorRedaction';
import { buildPostHogPrivacyInitOptions } from './posthogPrivacy';
import { RESIZE_OBSERVER_LOOP_ERROR_PATTERNS } from './resizeObserverNoise';
import { scrubSentryEventForPrivacy, scrubSentrySpanForPrivacy } from './sentryScrubber';
import { normalizeSentryRelease } from './sentryRelease';
import { isAllowListedAnalyticsEvent, sanitizeAnalyticsProperties } from './telemetryCatalog';
import type {
  PostHogClientLike,
  SentryClientHandleLike,
  SentryModuleLike,
  TelemetryConfig,
  TelemetryInitResult,
  TelemetryLoaders,
} from './telemetry';

export interface TelemetryInitRuntimePromises {
  sentryPromise?: Promise<SentryModuleLike>;
  retrySentry?: () => Promise<SentryModuleLike>;
  posthogPromise?: Promise<PostHogClientLike>;
  retryPostHog?: () => Promise<PostHogClientLike>;
}

export interface TelemetryInitRuntimeBridge {
  defaultPostHogHost: string;
  posthogCookielessDefaults: {
    readonly autocapture: false;
    readonly capture_pageview: false;
    readonly capture_pageleave: false;
    readonly persistence: 'sessionStorage';
    readonly person_profiles: 'never';
  };
  normalizeEnvValue: (value: unknown) => string | undefined;
  resolveSentryTracesSampleRate: (environment?: string) => number;
  isTelemetryBlocked: () => boolean;
  clearTabAnalyticsStorage: () => void;
  setSentryInitializing: (value: boolean) => void;
  clearQueuedExceptions: () => void;
  setPendingSentryInit: (fn: (() => void) | null) => void;
  completeSentryInit: (payload: {
    client: SentryModuleLike;
    activeClient: SentryClientHandleLike | null;
    errorRedactionApi: {
      normalizeErrorDetails: typeof normalizeErrorDetails;
      redactSensitiveText: typeof redactSensitiveText;
      sanitizeErrorContext: typeof sanitizeErrorContext;
    };
  }) => void;
  setPostHogInitializing: (value: boolean) => void;
  clearQueuedEvents: () => void;
  setPendingPostHogInit: (fn: (() => void) | null) => void;
  completePostHogInit: (payload: {
    client: PostHogClientLike;
    telemetryCatalogApi: {
      isAllowListedAnalyticsEvent: typeof isAllowListedAnalyticsEvent;
      sanitizeAnalyticsProperties: typeof sanitizeAnalyticsProperties;
    };
  }) => void;
  retryInit: (config: TelemetryConfig, loaders: TelemetryLoaders) => void;
}

async function finishSentryInit(
  config: TelemetryConfig,
  bridge: TelemetryInitRuntimeBridge,
  sentryPromise?: Promise<SentryModuleLike>,
  retrySentry?: () => Promise<SentryModuleLike>,
): Promise<boolean> {
  if (!sentryPromise) return false;
  const dsn = bridge.normalizeEnvValue(config.sentryDsn);
  if (!dsn) {
    bridge.setSentryInitializing(false);
    return false;
  }
  try {
    const sentry = await sentryPromise;
    if (bridge.isTelemetryBlocked()) {
      bridge.clearQueuedExceptions();
      if (retrySentry) {
        bridge.setPendingSentryInit(() => bridge.retryInit(config, { loadSentry: retrySentry }));
      }
      return false;
    }
    const environment = bridge.normalizeEnvValue(config.sentryEnvironment);
    const release = normalizeSentryRelease(config.sentryRelease);
    const initResult = sentry.init({
      dsn,
      ...(environment ? { environment } : {}),
      ...(release ? { release } : {}),
      tracesSampleRate: bridge.resolveSentryTracesSampleRate(environment),
      sendDefaultPii: false,
      ignoreErrors: [...RESIZE_OBSERVER_LOOP_ERROR_PATTERNS],
      beforeSend: scrubSentryEventForPrivacy,
      beforeSendTransaction: scrubSentryEventForPrivacy,
      beforeSendSpan: scrubSentrySpanForPrivacy,
    });
    const activeClient =
      sentry.getClient?.() ??
      (initResult && typeof (initResult as SentryClientHandleLike).getOptions === 'function'
        ? (initResult as SentryClientHandleLike)
        : null);
    bridge.completeSentryInit({
      client: sentry,
      activeClient,
      errorRedactionApi: {
        normalizeErrorDetails,
        redactSensitiveText,
        sanitizeErrorContext,
      },
    });
    return true;
  } catch {
    bridge.clearQueuedExceptions();
    return false;
  } finally {
    bridge.setSentryInitializing(false);
  }
}

async function finishPostHogInit(
  config: TelemetryConfig,
  bridge: TelemetryInitRuntimeBridge,
  posthogPromise?: Promise<PostHogClientLike>,
  retryPostHog?: () => Promise<PostHogClientLike>,
): Promise<boolean> {
  if (!posthogPromise) return false;
  const key = bridge.normalizeEnvValue(config.posthogKey);
  if (!key) {
    bridge.setPostHogInitializing(false);
    return false;
  }
  try {
    const posthog = await posthogPromise;
    if (bridge.isTelemetryBlocked()) {
      bridge.clearQueuedEvents();
      bridge.clearTabAnalyticsStorage();
      if (retryPostHog) {
        bridge.setPendingPostHogInit(() => bridge.retryInit(config, { loadPostHog: retryPostHog }));
      }
      return false;
    }
    const apiHost = bridge.normalizeEnvValue(config.posthogHost) ?? bridge.defaultPostHogHost;
    posthog.init(key, {
      api_host: apiHost,
      ...bridge.posthogCookielessDefaults,
      ...buildPostHogPrivacyInitOptions(bridge.isTelemetryBlocked),
    });
    bridge.completePostHogInit({
      client: posthog,
      telemetryCatalogApi: {
        isAllowListedAnalyticsEvent,
        sanitizeAnalyticsProperties,
      },
    });
    return true;
  } catch {
    bridge.clearQueuedEvents();
    return false;
  } finally {
    bridge.setPostHogInitializing(false);
  }
}

export async function initTelemetryRuntime(
  config: TelemetryConfig,
  promises: TelemetryInitRuntimePromises,
  bridge: TelemetryInitRuntimeBridge,
): Promise<TelemetryInitResult> {
  const [sentry, posthog] = await Promise.all([
    finishSentryInit(config, bridge, promises.sentryPromise, promises.retrySentry),
    finishPostHogInit(config, bridge, promises.posthogPromise, promises.retryPostHog),
  ]);
  return { sentry, posthog };
}
