import { normalizeSentryRelease as normalizeSharedSentryRelease } from '../src/utils/sentryRelease.ts';

export type TrustProxySetting = boolean | number | string;

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  geminiApiKey: string;
  geminiModelOverride: string | null;
  geminiFastModelOverride: string;
  fallbackModel: string;
  preferredModels: readonly string[];
  aiTimeoutMs: number;
  deepAiTimeoutMs: number;
  hubAccessToken: string | null;
  maxImageBytes: number;
  maxContextChars: number;
  maxHistoryTotalChars: number;
  maxAggregatePromptChars: number;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  trustProxy: TrustProxySetting;
  posthogApiKey?: string | null;
  posthogHost?: string;
  posthogHostMismatchWarning?: string | null;
  posthogAiPrivacyMode?: boolean;
  sentryDsn?: string | null;
  sentryEnvironment?: string;
  sentryRelease?: string | null;
  sentryTracesSampleRate?: number;
  requireSentryDsn?: boolean;
}

export const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const PREFERRED_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash'] as const;
export const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com';
export const DEFAULT_AI_TIMEOUT_MS = 45_000;
export const DEEP_AI_TIMEOUT_MS = 60_000;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_CONTEXT_CHARS = 18_000; // Matches 15.5k liveAppContext + headroom so Squad Profiles & Journey are never truncated
export const MAX_MESSAGE_CHARS = 8_000;
export const MAX_CLUB_NAME_CHARS = 200;
export const MAX_SAVE_DATE_CHARS = 64;
export const MAX_ACTIVE_SHAPE_CHARS = 100;
export const MAX_TACTIC_SUMMARY_CHARS = 4_000;
export const MAX_MATCH_SUMMARY_CHARS = 16_000;
export const MAX_JOURNEY_SUMMARY_CHARS = 24_000;
export const MAX_MATCH_DEBRIEF_PAYLOAD_CHARS =
  MAX_MATCH_SUMMARY_CHARS + MAX_TACTIC_SUMMARY_CHARS + 1_000; // 21,000: fits 16k match + 4k tactic + wrapper metadata
export const MAX_JOURNEY_REPORT_PAYLOAD_CHARS = MAX_JOURNEY_SUMMARY_CHARS; // 24,000
export const MAX_HISTORY_TURN_CHARS = 5_500;
export const MAX_HISTORY_TOTAL_CHARS = 22_000;
export const MAX_HISTORY_INPUT_CHARS = 48_000;
export const MAX_AGGREGATE_PROMPT_CHARS = 60_000;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
export const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 60;

/**
 * Parses the optional TRUST_PROXY env var for Express `app.set('trust proxy', ...)`.
 * Defaults to `false` (fail-safe for direct deployments) and accepts non-negative
 * integer hop counts or Express-supported boolean/subnet values.
 */
export function parseTrustProxy(rawValue: string | undefined): TrustProxySetting {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  if (lower === 'false') {
    return false;
  }
  if (lower === 'true') {
    return true;
  }
  if (/^\d+$/.test(trimmed)) {
    const hops = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(hops) ? hops : false;
  }
  if (/^-\d+$/.test(trimmed)) {
    return false;
  }
  return trimmed;
}

export interface ResolvedServerPostHogConfig {
  apiKey: string | null;
  host: string;
  hostOrigin: string | null;
  hostMismatchWarning: string | null;
}

export function normalizePostHogHost(rawValue: string | null | undefined): string | null {
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : null;
}

export function resolvePostHogHostOrigin(host: string | null | undefined): string | null {
  const normalized = normalizePostHogHost(host);
  if (!normalized) return null;
  try {
    return new URL(normalized).origin;
  } catch {
    return null;
  }
}

export function resolveServerPostHogConfig(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedServerPostHogConfig {
  const apiKey = (env.POSTHOG_API_KEY || env.VITE_POSTHOG_KEY || '').trim() || null;
  const serverHost = normalizePostHogHost(env.POSTHOG_HOST);
  const clientHost = normalizePostHogHost(env.VITE_POSTHOG_HOST);
  const host = serverHost ?? clientHost ?? DEFAULT_POSTHOG_HOST;
  const hostOrigin = resolvePostHogHostOrigin(host);

  let hostMismatchWarning: string | null = null;
  if (serverHost && clientHost) {
    const serverComparable = (resolvePostHogHostOrigin(serverHost) ?? serverHost).toLowerCase();
    const clientComparable = (resolvePostHogHostOrigin(clientHost) ?? clientHost).toLowerCase();
    if (serverComparable !== clientComparable) {
      hostMismatchWarning = `PostHog host mismatch: POSTHOG_HOST (${serverHost}) differs from VITE_POSTHOG_HOST (${clientHost}); using ${host}.`;
    }
  }

  return {
    apiKey,
    host,
    hostOrigin,
    hostMismatchWarning,
  };
}

export function normalizeSentryRelease(rawValue: string | null | undefined): string | null {
  return normalizeSharedSentryRelease(rawValue) ?? null;
}

export function parseBooleanEnvFlag(rawValue: string | undefined): boolean {
  const normalized = (rawValue || '').trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

/**
 * Loads strictly server-side configuration.
 * Never falls back to VITE_GEMINI_API_KEY or any client-exposed secret env var.
 * Public PostHog project ingest keys (POSTHOG_API_KEY / VITE_POSTHOG_KEY) are optional.
 */
export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = (env.NODE_ENV || 'development').trim();
  const isDev = nodeEnv !== 'production';
  const defaultAppPort = Number(env.DEFAULT_APP_PORT) || 3000;
  const rawPort = Number(env.PORT);
  const nginxPort = Number(env.NGINX_PORT);
  const port =
    isDev || (rawPort > 0 && nginxPort > 0 && rawPort === nginxPort)
      ? defaultAppPort
      : rawPort || defaultAppPort;
  const geminiApiKey = (env.GEMINI_API_KEY || '').trim();
  const rawModelOverride = (env.GEMINI_MODEL || '').trim();
  const rawFastModelOverride = (env.GEMINI_FAST_MODEL || '').trim();
  const rawHubToken = (env.HUB_ACCESS_TOKEN || '').trim();
  const posthog = resolveServerPostHogConfig(env);
  // Privacy hardening: always redact prompt/completion content for Gemini AI Observability.
  const posthogAiPrivacyMode = true;
  // Never fall back to VITE_SENTRY_DSN: backend and frontend report to separate Sentry projects.
  const rawSentryDsn = (env.SENTRY_DSN || '').trim();
  const requireSentryDsn = parseBooleanEnvFlag(env.REQUIRE_SENTRY_DSN);
  const rawSentryEnvironment = (env.SENTRY_ENVIRONMENT || '').trim() || nodeEnv;
  const sentryRelease = normalizeSentryRelease(
    env.SENTRY_RELEASE ||
      env.RENDER_GIT_COMMIT ||
      env.VERCEL_GIT_COMMIT_SHA ||
      env.GITHUB_SHA ||
      null,
  );
  const rawSentryRate = Number(env.SENTRY_TRACES_SAMPLE_RATE);
  const sentryTracesSampleRate =
    Number.isFinite(rawSentryRate) && rawSentryRate >= 0 && rawSentryRate <= 1
      ? rawSentryRate
      : isDev
        ? 1.0
        : 0.1;

  return {
    port,
    nodeEnv,
    geminiApiKey,
    geminiModelOverride: rawModelOverride || null,
    geminiFastModelOverride: rawFastModelOverride || FALLBACK_GEMINI_MODEL,
    fallbackModel: FALLBACK_GEMINI_MODEL,
    preferredModels: PREFERRED_GEMINI_MODELS,
    aiTimeoutMs: DEFAULT_AI_TIMEOUT_MS,
    deepAiTimeoutMs: DEEP_AI_TIMEOUT_MS,
    hubAccessToken: rawHubToken || null,
    maxImageBytes: MAX_IMAGE_BYTES,
    maxContextChars: MAX_CONTEXT_CHARS,
    maxHistoryTotalChars: MAX_HISTORY_TOTAL_CHARS,
    maxAggregatePromptChars: MAX_AGGREGATE_PROMPT_CHARS,
    rateLimitWindowMs: Number(env.RATE_LIMIT_WINDOW_MS) || DEFAULT_RATE_LIMIT_WINDOW_MS,
    rateLimitMaxRequests: Number(env.RATE_LIMIT_MAX_REQUESTS) || DEFAULT_RATE_LIMIT_MAX_REQUESTS,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    posthogApiKey: posthog.apiKey,
    posthogHost: posthog.host,
    posthogHostMismatchWarning: posthog.hostMismatchWarning,
    posthogAiPrivacyMode,
    sentryDsn: rawSentryDsn || null,
    sentryEnvironment: rawSentryEnvironment,
    sentryRelease,
    sentryTracesSampleRate,
    requireSentryDsn,
  };
}
