import {
  GoogleGenAI,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type GoogleGenAIOptions,
} from '@google/genai';
import { PostHogGoogleGenAI } from '@posthog/ai/gemini';
import { PostHog } from 'posthog-node';
import { normalizeSentryRelease } from '../src/utils/sentryRelease.ts';
import { DEFAULT_POSTHOG_HOST, normalizePostHogHost } from './config.ts';

export const DEFAULT_AI_DISTINCT_ID = 'fm27-command-hub-server';
export const TELEMETRY_OPT_OUT_HEADER = 'x-fm27-telemetry-opt-out';
export const TELEMETRY_SESSION_HEADER = 'x-fm27-session-id';
const VALID_EPHEMERAL_SESSION_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

export type HeaderLookupMap = Record<string, string | string[] | undefined>;

function readHeaderValue(headers: HeaderLookupMap | undefined, name: string): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  const direct = headers[target] ?? headers[name];
  let raw: string | string[] | undefined = direct;
  if (raw === undefined) {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === target) {
        raw = value;
        break;
      }
    }
  }
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (typeof first !== 'string') return null;
  const trimmed = first.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isTelemetryOptOutRequest(headers: HeaderLookupMap | undefined): boolean {
  const explicit = readHeaderValue(headers, TELEMETRY_OPT_OUT_HEADER)?.toLowerCase();
  if (explicit === '1' || explicit === 'true') {
    return true;
  }
  if (readHeaderValue(headers, 'sec-gpc') === '1') {
    return true;
  }
  if (readHeaderValue(headers, 'dnt') === '1') {
    return true;
  }
  return false;
}

export function extractValidatedSessionId(
  headers: HeaderLookupMap | undefined,
): string | undefined {
  const raw = readHeaderValue(headers, TELEMETRY_SESSION_HEADER);
  if (!raw || !VALID_EPHEMERAL_SESSION_ID_RE.test(raw)) {
    return undefined;
  }
  return raw;
}

export interface AiTraceContext {
  route?: string;
  traceId?: string;
  sessionId?: string;
  distinctId?: string;
  reasoningMode?: string;
  isFailover?: boolean;
  optOut?: boolean;
  appVersion?: string | null;
}

export interface PostHogMonitoringArgs {
  posthogDistinctId?: string;
  posthogTraceId?: string;
  posthogPrivacyMode?: boolean;
  posthogProperties?: Record<string, string | boolean>;
}

export interface PostHogClientLike {
  shutdown: () => Promise<void>;
}

export interface PostHogGeminiClientLike {
  models: {
    generateContent: (
      params: GenerateContentParameters & PostHogMonitoringArgs,
    ) => Promise<GenerateContentResponse>;
  };
}

export interface ObservedGeminiClientLike {
  models: {
    generateContent: (
      params: GenerateContentParameters,
      trace?: AiTraceContext,
    ) => Promise<GenerateContentResponse>;
    list?: () => Promise<AsyncIterable<{ name?: string }> | { models?: Array<{ name?: string }> }>;
  };
}

export interface AiObservabilityConfig {
  apiKey?: string | null;
  host?: string;
  privacyMode?: boolean;
  appVersion?: string | null;
}

export interface PostHogClientCreateOptions {
  host: string;
  privacyMode: boolean;
}

export interface AiObservabilityDeps {
  createPostHogClient?: (
    apiKey: string,
    host: string,
    options?: PostHogClientCreateOptions,
  ) => PostHogClientLike;
  createPostHogGeminiClient?: (
    options: GoogleGenAIOptions & { posthog: PostHogClientLike },
  ) => PostHogGeminiClientLike;
  createPlainGeminiClient?: (options: GoogleGenAIOptions) => ObservedGeminiClientLike;
}

export interface AiObservabilityRuntime {
  readonly enabled: boolean;
  readonly host: string;
  readonly privacyMode: boolean;
  createGeminiClient: (
    apiKey: string,
    extraOptions?: Omit<GoogleGenAIOptions, 'apiKey'>,
  ) => ObservedGeminiClientLike;
  shutdown: () => Promise<void>;
}

function normalizeNonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildPostHogMonitoringArgs(
  trace: AiTraceContext | undefined,
  _privacyMode = true,
  defaultAppVersion?: string | null,
): PostHogMonitoringArgs {
  const properties: Record<string, string | boolean> = {
    app: 'fm27-command-hub',
  };
  const appVersion = normalizeSentryRelease(trace?.appVersion ?? defaultAppVersion);
  if (appVersion) {
    properties.app_version = appVersion;
  }
  const route = normalizeNonEmpty(trace?.route);
  if (route) {
    properties.route = route;
  }
  const sessionId = normalizeNonEmpty(trace?.sessionId);
  if (sessionId) {
    properties.$ai_session_id = sessionId;
  }
  const reasoningMode = normalizeNonEmpty(trace?.reasoningMode);
  if (reasoningMode) {
    properties.reasoning_mode = reasoningMode;
  }
  if (typeof trace?.isFailover === 'boolean') {
    properties.is_failover = trace.isFailover;
  }

  const traceId = normalizeNonEmpty(trace?.traceId);
  const distinctId = normalizeNonEmpty(trace?.distinctId) ?? DEFAULT_AI_DISTINCT_ID;

  return {
    posthogDistinctId: distinctId,
    ...(traceId ? { posthogTraceId: traceId } : {}),
    posthogPrivacyMode: true,
    posthogProperties: properties,
  };
}

export function createAiObservabilityRuntime(
  config: AiObservabilityConfig = {},
  deps: AiObservabilityDeps = {},
): AiObservabilityRuntime {
  const apiKey = normalizeNonEmpty(config.apiKey);
  const host = normalizePostHogHost(config.host) ?? DEFAULT_POSTHOG_HOST;
  const appVersion = normalizeSentryRelease(config.appVersion);
  // Privacy hardening: always keep privacyMode enabled so FM save data,
  // prompts, screenshots, and completions are never sent to PostHog.
  const privacyMode = true;

  const createPlainClient =
    deps.createPlainGeminiClient ??
    ((options: GoogleGenAIOptions): ObservedGeminiClientLike => {
      const plain = new GoogleGenAI(options);
      return {
        models: {
          generateContent: (params) => plain.models.generateContent(params),
          list: () => plain.models.list(),
        },
      };
    });

  if (!apiKey) {
    return {
      enabled: false,
      host,
      privacyMode,
      createGeminiClient: (geminiApiKey, extraOptions) =>
        createPlainClient({ apiKey: geminiApiKey, ...extraOptions }),
      shutdown: async () => {},
    };
  }

  const createPostHog =
    deps.createPostHogClient ??
    ((key: string, phHost: string, options?: PostHogClientCreateOptions): PostHogClientLike =>
      new PostHog(key, {
        host: options?.host ?? phHost,
        privacyMode: options?.privacyMode ?? true,
      }));

  const createObservedGemini =
    deps.createPostHogGeminiClient ??
    ((options: GoogleGenAIOptions & { posthog: PostHogClientLike }): PostHogGeminiClientLike =>
      new PostHogGoogleGenAI({
        ...options,
        posthog: options.posthog as PostHog,
      }));

  let posthogClient: PostHogClientLike | null = null;
  let isShutDown = false;

  const getOrCreatePostHogClient = (): PostHogClientLike => {
    if (!posthogClient) {
      posthogClient = createPostHog(apiKey, host, { host, privacyMode });
    }
    return posthogClient;
  };

  return {
    enabled: true,
    host,
    privacyMode,
    createGeminiClient: (geminiApiKey, extraOptions) => {
      const phClient = getOrCreatePostHogClient();
      const observed = createObservedGemini({
        apiKey: geminiApiKey,
        ...extraOptions,
        posthog: phClient,
      });
      let plainClient: ObservedGeminiClientLike | null = null;
      const getPlainClient = (): ObservedGeminiClientLike => {
        if (!plainClient) {
          plainClient = createPlainClient({ apiKey: geminiApiKey, ...extraOptions });
        }
        return plainClient;
      };
      return {
        models: {
          generateContent: (params, trace) => {
            if (trace?.optOut === true) {
              return getPlainClient().models.generateContent(params);
            }
            const monitoring = buildPostHogMonitoringArgs(trace, privacyMode, appVersion);
            return observed.models.generateContent({
              ...params,
              ...monitoring,
            });
          },
          list: () => {
            const plain = getPlainClient();
            if (typeof plain.models.list === 'function') {
              return plain.models.list();
            }
            return Promise.resolve({ models: [] });
          },
        },
      };
    },
    shutdown: async () => {
      if (isShutDown || !posthogClient) {
        return;
      }
      isShutDown = true;
      const clientToFlush = posthogClient;
      posthogClient = null;
      try {
        await clientToFlush.shutdown();
      } catch {
        // Never fail server shutdown if PostHog telemetry flush cannot reach the network
      }
    },
  };
}
