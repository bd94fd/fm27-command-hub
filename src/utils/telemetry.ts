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
}

export interface PostHogClientLike {
  init: (apiKey: string, options?: PostHogInitOptions) => unknown;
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
  if (!dsn || sentryInitialized || !loadSentry) return false;
  try {
    const sentry = await loadSentry();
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
    });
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
      const mod = await import('posthog-js');
      return mod.default;
    };
  }

  return initTelemetry(config, loaders);
}

export function resetTelemetryStateForTests(): void {
  sentryInitialized = false;
  posthogInitialized = false;
}
