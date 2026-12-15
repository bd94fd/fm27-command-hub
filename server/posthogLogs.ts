/**
 * PostHog Logs (OpenTelemetry OTLP) for the Node server.
 *
 * Uses a dedicated LoggerProvider and logger. It is NOT registered as the
 * global OTel logger provider and is not attached to console or any existing
 * logger, so only lines emitted through `emitPostHogLog` are exported.
 *
 * Reuses the project's existing PostHog env names (POSTHOG_API_KEY /
 * VITE_POSTHOG_KEY and POSTHOG_HOST / VITE_POSTHOG_HOST). Created lazily
 * because server.ts loads .env (dotenv) after this module is imported.
 * Missing config never breaks the server.
 */

import { SeverityNumber } from '@opentelemetry/api-logs';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs';

export type PostHogLogLevel = 'debug' | 'info' | 'warn' | 'error';
export type PostHogLogAttributes = Record<string, string | number | boolean>;

export interface PostHogLogRecord {
  severityNumber: SeverityNumber;
  severityText: string;
  body: string;
  attributes?: PostHogLogAttributes;
}

export interface PostHogLoggerLike {
  emit(record: PostHogLogRecord): void;
}

export interface PostHogLoggerProviderLike {
  getLogger(name: string): PostHogLoggerLike;
  shutdown(): Promise<void>;
}

export interface PostHogLogsRuntimeDeps {
  env?: NodeJS.ProcessEnv;
  createProvider?: (options: {
    token: string;
    host: string;
    environment: string;
  }) => PostHogLoggerProviderLike;
}

const SEVERITY: Record<PostHogLogLevel, SeverityNumber> = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

function defaultCreateProvider(options: {
  token: string;
  host: string;
  environment: string;
}): PostHogLoggerProviderLike {
  return new LoggerProvider({
    resource: resourceFromAttributes({
      'service.name': 'fm27-command-hub-server',
      'deployment.environment': options.environment,
    }),
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: `${options.host.replace(/\/+$/, '')}/i/v1/logs`,
          headers: { Authorization: `Bearer ${options.token}` },
        }),
      }),
    ],
  });
}

let provider: PostHogLoggerProviderLike | null = null;
let logger: PostHogLoggerLike | null | undefined;
let runtimeDeps: PostHogLogsRuntimeDeps = {};

function getPostHogLogger(): PostHogLoggerLike | null {
  if (logger !== undefined) return logger;
  try {
    const env = runtimeDeps.env ?? process.env;
    const token = (env.POSTHOG_API_KEY || env.VITE_POSTHOG_KEY || '').trim();
    const host = (env.POSTHOG_HOST || env.VITE_POSTHOG_HOST || '').trim();
    if (!token || !host) {
      logger = null;
      return null;
    }
    const createProvider = runtimeDeps.createProvider ?? defaultCreateProvider;
    provider = createProvider({
      token,
      host,
      environment: (env.NODE_ENV || 'development').trim() || 'development',
    });
    // Taken from the provider we built, not the global `logs` API.
    logger = provider.getLogger('fm27-command-hub');
    return logger;
  } catch {
    logger = null;
    return null;
  }
}

/** Queues one log line for PostHog. Never throws and never waits on delivery. */
export function emitPostHogLog(
  level: PostHogLogLevel,
  body: string,
  attributes?: PostHogLogAttributes,
): void {
  try {
    getPostHogLogger()?.emit({
      severityNumber: SEVERITY[level],
      severityText: level.toUpperCase(),
      body,
      attributes,
    });
  } catch {
    // Logging must never fail the app's own work.
  }
}

/** Flushes buffered log lines on shutdown (bounded wait, never throws). */
export async function shutdownPostHogLogs(timeoutMs = 3000): Promise<void> {
  if (!provider) return;
  const activeProvider = provider;
  provider = null;
  logger = undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      activeProvider.shutdown(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref();
      }),
    ]);
  } catch {
    // Logging must never block or fail shutdown.
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function configurePostHogLogsForTests(deps: PostHogLogsRuntimeDeps): void {
  provider = null;
  logger = undefined;
  runtimeDeps = deps;
}

export function resetPostHogLogsForTests(): void {
  provider = null;
  logger = undefined;
  runtimeDeps = {};
}
