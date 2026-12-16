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

import { isUsageSignalsEnabled, subscribeUsageSignalsPreference } from './usageSignals';

export const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';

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
}

export interface SentryModuleLike {
  init: (options: SentryInitOptions) => unknown;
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
  capture_exceptions: {
    capture_unhandled_errors: boolean;
    capture_unhandled_rejections: boolean;
    capture_console_errors: boolean;
  };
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

let sentryInitialized = false;
let sentryInitializing = false;
let posthogInitialized = false;
let posthogInitializing = false;
let posthogClient: PostHogClientLike | null = null;
let pendingSentryInit: {
  config: TelemetryConfig;
  loadSentry: () => Promise<SentryModuleLike>;
} | null = null;
let pendingPostHogInit: {
  config: TelemetryConfig;
  loadPostHog: () => Promise<PostHogClientLike>;
} | null = null;
let unsubscribePreferenceListener: (() => void) | null = null;

function syncPostHogPrivacyPreference(): void {
  const allowed = isUsageSignalsEnabled();
  if (!allowed) {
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
    const { config, loadSentry } = pendingSentryInit;
    void initSentryIfConfigured(config, loadSentry);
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
    const { config, loadPostHog } = pendingPostHogInit;
    void initPostHogIfConfigured(config, loadPostHog);
  }
}

function ensurePreferenceSubscription(): void {
  if (unsubscribePreferenceListener) return;
  unsubscribePreferenceListener = subscribeUsageSignalsPreference(() => {
    syncPostHogPrivacyPreference();
  });
}

/**
 * Capture a product-analytics event. A silent no-op until PostHog has been
 * configured and initialised, and while the user is opted out via the app's
 * privacy toggle or browser DNT/GPC signals.
 */
export function captureEvent(event: string, properties?: Record<string, unknown>): void {
  if (!posthogInitialized || !posthogClient?.capture || !isUsageSignalsEnabled()) return;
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
  const dsn = normalizeEnvValue(config.sentryDsn);
  if (!dsn || sentryInitialized || sentryInitializing || !loadSentry) return false;
  ensurePreferenceSubscription();
  if (!isUsageSignalsEnabled()) {
    pendingSentryInit = { config, loadSentry };
    return false;
  }
  sentryInitializing = true;
  try {
    const sentry = await loadSentry();
    if (!isUsageSignalsEnabled()) {
      pendingSentryInit = { config, loadSentry };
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
    });
    sentryInitialized = true;
    pendingSentryInit = null;
    return true;
  } catch {
    return false;
  } finally {
    sentryInitializing = false;
  }
}

async function initPostHogIfConfigured(
  config: TelemetryConfig,
  loadPostHog?: () => Promise<PostHogClientLike>,
): Promise<boolean> {
  const key = normalizeEnvValue(config.posthogKey);
  if (!key || posthogInitialized || posthogInitializing || !loadPostHog) return false;
  ensurePreferenceSubscription();
  if (!isUsageSignalsEnabled()) {
    pendingPostHogInit = { config, loadPostHog };
    return false;
  }
  posthogInitializing = true;
  try {
    const posthog = await loadPostHog();
    if (!isUsageSignalsEnabled()) {
      pendingPostHogInit = { config, loadPostHog };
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
      // Error tracking: autocapture uncaught errors and unhandled promise rejections.
      capture_exceptions: {
        capture_unhandled_errors: true,
        capture_unhandled_rejections: true,
        capture_console_errors: false,
      },
    });
    posthogClient = posthog;
    posthogInitialized = true;
    pendingPostHogInit = null;
    return true;
  } catch {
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
      const { init, browserTracingIntegration } = await import('@sentry/react');
      return {
        init: (options) =>
          init({
            ...options,
            integrations: [browserTracingIntegration()],
          }),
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
  posthogInitialized = false;
  posthogInitializing = false;
  posthogClient = null;
  pendingSentryInit = null;
  pendingPostHogInit = null;
  unsubscribePreferenceListener?.();
  unsubscribePreferenceListener = null;
}
