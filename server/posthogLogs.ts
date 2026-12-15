/**
 * PostHog Logs (OpenTelemetry OTLP) for the Node server.
 *
 * Uses a dedicated LoggerProvider and logger. It is NOT registered as the
 * global OTel logger provider and is not attached to console or any existing
 * logger, so only lines emitted through `emitPostHogLog` are exported.
 *
 * Reuses the project's existing PostHog env names (VITE_POSTHOG_KEY /
 * VITE_POSTHOG_HOST). Created lazily because server.ts loads .env (dotenv)
 * after this module is imported. Missing config never breaks the server.
 */

import { SeverityNumber } from '@opentelemetry/api-logs';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type LogAttributes = Record<string, string | number | boolean>;

interface PostHogLogger {
  emit(record: {
    severityNumber: SeverityNumber;
    severityText: string;
    body: string;
    attributes?: LogAttributes;
  }): void;
}

const SEVERITY: Record<LogLevel, SeverityNumber> = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

let provider: LoggerProvider | null = null;
let logger: PostHogLogger | null | undefined;

function getPostHogLogger(): PostHogLogger | null {
  if (logger !== undefined) return logger;
  try {
    const token = process.env.VITE_POSTHOG_KEY?.trim();
    const host = process.env.VITE_POSTHOG_HOST?.trim();
    if (!token || !host) {
      if (process.env.NODE_ENV !== 'production') {
        const missing = !token ? 'VITE_POSTHOG_KEY' : 'VITE_POSTHOG_HOST';
        console.warn(
          `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
        );
      }
      logger = null;
      return null;
    }
    provider = new LoggerProvider({
      resource: resourceFromAttributes({
        'service.name': 'fm27-command-hub-server',
        'deployment.environment': process.env.NODE_ENV || 'development',
      }),
      processors: [
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({
            url: `${host.replace(/\/+$/, '')}/i/v1/logs`,
            headers: { Authorization: `Bearer ${token}` },
          }),
        }),
      ],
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
export function emitPostHogLog(level: LogLevel, body: string, attributes?: LogAttributes): void {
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
  try {
    await Promise.race([
      provider.shutdown(),
      new Promise<void>((resolve) => {
        setTimeout(resolve, timeoutMs).unref();
      }),
    ]);
  } catch {
    // Logging must never block or fail shutdown.
  }
}
