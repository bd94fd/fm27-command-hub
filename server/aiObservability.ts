import {
  GoogleGenAI,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type GoogleGenAIOptions,
} from '@google/genai';
import { PostHogGoogleGenAI } from '@posthog/ai/gemini';
import { PostHog } from 'posthog-node';
import { DEFAULT_POSTHOG_HOST } from './config.ts';

export const DEFAULT_AI_DISTINCT_ID = 'fm27-command-hub-server';

export interface AiTraceContext {
  route?: string;
  traceId?: string;
  distinctId?: string;
  reasoningMode?: string;
  isFailover?: boolean;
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
}

export interface AiObservabilityDeps {
  createPostHogClient?: (apiKey: string, host: string) => PostHogClientLike;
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
  privacyMode: boolean,
): PostHogMonitoringArgs {
  const properties: Record<string, string | boolean> = {
    app: 'fm27-command-hub',
  };
  const route = normalizeNonEmpty(trace?.route);
  if (route) {
    properties.route = route;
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
    posthogPrivacyMode: privacyMode,
    posthogProperties: properties,
  };
}

export function createAiObservabilityRuntime(
  config: AiObservabilityConfig = {},
  deps: AiObservabilityDeps = {},
): AiObservabilityRuntime {
  const apiKey = normalizeNonEmpty(config.apiKey);
  const host = normalizeNonEmpty(config.host) ?? DEFAULT_POSTHOG_HOST;
  const privacyMode = Boolean(config.privacyMode);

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
    ((key: string, phHost: string): PostHogClientLike =>
      new PostHog(key, {
        host: phHost,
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
      posthogClient = createPostHog(apiKey, host);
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
      let plainForList: ObservedGeminiClientLike | null = null;
      return {
        models: {
          generateContent: (params, trace) => {
            const monitoring = buildPostHogMonitoringArgs(trace, privacyMode);
            return observed.models.generateContent({
              ...params,
              ...monitoring,
            });
          },
          list: () => {
            if (!plainForList) {
              plainForList = createPlainClient({ apiKey: geminiApiKey, ...extraOptions });
            }
            if (typeof plainForList.models.list === 'function') {
              return plainForList.models.list();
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
