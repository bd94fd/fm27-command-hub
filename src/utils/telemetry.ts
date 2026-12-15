/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Optional third-party client telemetry (Sentry error tracking & PostHog
 * analytics / session replay / heatmaps). Both SDKs are dynamically imported
 * only when their public VITE_* environment variables are configured, keeping
 * unconfigured builds, local dev, tests, and CI at zero runtime overhead and
 * zero network calls.
 */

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
  capture_exceptions: {
    capture_unhandled_errors: boolean;
    capture_unhandled_rejections: boolean;
    capture_console_errors: boolean;
  };
}

export interface PostHogClientLike {
  init: (apiKey: string, options?: PostHogInitOptions) => unknown;
  capture?: (event: string, properties?: Record<string, unknown>) => unknown;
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
let posthogInitialized = false;
let posthogClient: PostHogClientLike | null = null;

/**
 * Capture a product-analytics event. A silent no-op until PostHog has been
 * configured and initialised, so call sites never need to guard it and
 * analytics can never break the app's own work.
 */
export function captureEvent(event: string, properties?: Record<string, unknown>): void {
  if (!posthogInitialized || !posthogClient?.capture) return;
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

async function initSentryIfConfigured(
  config: TelemetryConfig,
  loadSentry?: () => Promise<SentryModuleLike>,
): Promise<boolean> {
  const dsn = normalizeEnvValue(config.sentryDsn);
  if (!dsn || sentryInitialized || !loadSentry) return false;
  try {
    const sentry = await loadSentry();
    const environment = normalizeEnvValue(config.sentryEnvironment);
    const release = normalizeEnvValue(config.sentryRelease);
    sentry.init({
      dsn,
      ...(environment ? { environment } : {}),
      ...(release ? { release } : {}),
      sendDefaultPii: false,
    });
    sentryInitialized = true;
    return true;
  } catch {
    return false;
  }
}

async function initPostHogIfConfigured(
  config: TelemetryConfig,
  loadPostHog?: () => Promise<PostHogClientLike>,
): Promise<boolean> {
  const key = normalizeEnvValue(config.posthogKey);
  if (!key || posthogInitialized || !loadPostHog) return false;
  try {
    const posthog = await loadPostHog();
    const apiHost = normalizeEnvValue(config.posthogHost) ?? DEFAULT_POSTHOG_HOST;
    posthog.init(key, {
      api_host: apiHost,
      autocapture: true,
      capture_pageview: true,
      capture_pageleave: true,
      enable_heatmaps: true,
      disable_session_recording: false,
      // Error tracking: autocapture uncaught errors and unhandled promise rejections.
      capture_exceptions: {
        capture_unhandled_errors: true,
        capture_unhandled_rejections: true,
        capture_console_errors: false,
      },
    });
    posthogClient = posthog;
    posthogInitialized = true;
    return true;
  } catch {
    return false;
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
      const { init } = await import('@sentry/react');
      return { init };
    };
  }
  if (hasEnv && import.meta.env.VITE_POSTHOG_KEY) {
    loaders.loadPostHog = async () => {
      const mod = await import('posthog-js');
      return mod.default;
    };
  }

  return initTelemetry(config, loaders);
}

export function resetTelemetryStateForTests(): void {
  sentryInitialized = false;
  posthogInitialized = false;
  posthogClient = null;
}
