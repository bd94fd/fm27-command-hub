import type { NextFunction, Request, Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  DEFAULT_RATE_LIMIT_MAX_REQUESTS,
  DEFAULT_RATE_LIMIT_WINDOW_MS,
  MAX_ACTIVE_SHAPE_CHARS,
  MAX_AGGREGATE_PROMPT_CHARS,
  MAX_CLUB_NAME_CHARS,
  MAX_CONTEXT_CHARS,
  MAX_HISTORY_INPUT_CHARS,
  MAX_HISTORY_TOTAL_CHARS,
  MAX_IMAGE_BYTES,
  MAX_JOURNEY_SUMMARY_CHARS,
  MAX_MATCH_SUMMARY_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_SAVE_DATE_CHARS,
  MAX_TACTIC_SUMMARY_CHARS,
} from '../config.ts';

export interface SecurityGuardOptions {
  hubAccessToken?: string | null;
  maxImageBytes?: number;
  maxContextChars?: number;
  maxMessageChars?: number;
  maxClubNameChars?: number;
  maxSaveDateChars?: number;
  maxActiveShapeChars?: number;
  maxTacticSummaryChars?: number;
  maxMatchSummaryChars?: number;
  maxJourneySummaryChars?: number;
  maxHistoryInputChars?: number;
  maxHistoryTotalChars?: number;
  maxAggregatePromptChars?: number;
  rateLimitWindowMs?: number;
  rateLimitMaxRequests?: number;
  now?: () => number;
}

function measureStructuredFieldChars(value: unknown): number | null {
  if (typeof value === 'string') {
    return value.length;
  }
  if (value !== null && typeof value === 'object') {
    try {
      return JSON.stringify(value).length;
    } catch {
      return null;
    }
  }
  return 0;
}

function measureHistoryTextChars(history: unknown[]): number {
  let total = 0;
  for (const item of history) {
    if (item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string') {
      total += (item as { text: string }).text.length;
    }
  }
  return total;
}

function estimateBase64DecodedBytes(b64: string): number {
  const cleaned = b64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned) return 0;
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

export function extractClientIp(req: Request): string {
  const reqIp = typeof req.ip === 'string' ? req.ip.trim() : '';
  if (reqIp) {
    return reqIp;
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function extractProvidedHubToken(req: Request): string {
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const headerToken =
    typeof req.headers['x-hub-access-token'] === 'string'
      ? req.headers['x-hub-access-token'].trim()
      : '';
  return bearerToken || headerToken;
}

export function verifyHubAccessToken(provided: string, expected: string): boolean {
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export function createPreBodySecurityGuard(options: SecurityGuardOptions = {}) {
  const hubAccessToken = options.hubAccessToken ?? null;
  const windowMs = options.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const maxRequests = options.rateLimitMaxRequests ?? DEFAULT_RATE_LIMIT_MAX_REQUESTS;
  const now = options.now ?? (() => Date.now());

  const requestTimestampsByIp = new Map<string, number[]>();
  const MAX_TRACKED_IPS = 2000;
  let lastPrunedAtMs = 0;

  function pruneStaleIps(cutoffMs: number, currentMs: number): void {
    if (currentMs - lastPrunedAtMs < windowMs && requestTimestampsByIp.size < MAX_TRACKED_IPS) {
      return;
    }
    lastPrunedAtMs = currentMs;
    for (const [trackedIp, timestamps] of requestTimestampsByIp.entries()) {
      const active = timestamps.filter((ts) => ts > cutoffMs);
      if (active.length === 0) {
        requestTimestampsByIp.delete(trackedIp);
      } else if (active.length !== timestamps.length) {
        requestTimestampsByIp.set(trackedIp, active);
      }
    }
    if (requestTimestampsByIp.size >= MAX_TRACKED_IPS) {
      const oldestKey = requestTimestampsByIp.keys().next().value;
      if (oldestKey !== undefined) {
        requestTimestampsByIp.delete(oldestKey);
      }
    }
  }

  return function preBodySecurityGuard(req: Request, res: Response, next: NextFunction) {
    // 1. Optional HUB_ACCESS_TOKEN verification
    if (hubAccessToken) {
      const provided = extractProvidedHubToken(req);
      if (!verifyHubAccessToken(provided, hubAccessToken)) {
        return res.status(401).json({
          error: 'Unauthorized: invalid or missing HUB_ACCESS_TOKEN.',
        });
      }
    }

    // 2. Sliding-window rate limiting per client IP with periodic stale-IP pruning
    const ip = extractClientIp(req);
    const currentMs = now();
    const cutoff = currentMs - windowMs;
    pruneStaleIps(cutoff, currentMs);
    const recent = (requestTimestampsByIp.get(ip) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      requestTimestampsByIp.set(ip, recent);
      return res.status(429).json({
        error: 'Rate limit exceeded. Please wait a moment before trying again.',
      });
    }
    recent.push(currentMs);
    requestTimestampsByIp.set(ip, recent);

    return next();
  };
}

export function createPayloadSecurityGuard(options: SecurityGuardOptions = {}) {
  const maxImageBytes = options.maxImageBytes ?? MAX_IMAGE_BYTES;
  const maxContextChars = options.maxContextChars ?? MAX_CONTEXT_CHARS;
  const maxMessageChars = options.maxMessageChars ?? MAX_MESSAGE_CHARS;
  const maxClubNameChars = options.maxClubNameChars ?? MAX_CLUB_NAME_CHARS;
  const maxSaveDateChars = options.maxSaveDateChars ?? MAX_SAVE_DATE_CHARS;
  const maxActiveShapeChars = options.maxActiveShapeChars ?? MAX_ACTIVE_SHAPE_CHARS;
  const maxTacticSummaryChars = options.maxTacticSummaryChars ?? MAX_TACTIC_SUMMARY_CHARS;
  const maxMatchSummaryChars = options.maxMatchSummaryChars ?? MAX_MATCH_SUMMARY_CHARS;
  const maxJourneySummaryChars = options.maxJourneySummaryChars ?? MAX_JOURNEY_SUMMARY_CHARS;
  const maxHistoryInputChars = options.maxHistoryInputChars ?? MAX_HISTORY_INPUT_CHARS;
  const maxHistoryTotalChars = options.maxHistoryTotalChars ?? MAX_HISTORY_TOTAL_CHARS;
  const maxAggregatePromptChars = options.maxAggregatePromptChars ?? MAX_AGGREGATE_PROMPT_CHARS;

  const stringFieldLimits: ReadonlyArray<readonly [string, number]> = [
    ['message', maxMessageChars],
    ['clubName', maxClubNameChars],
    ['currentSaveDate', maxSaveDateChars],
    ['activeShape', maxActiveShapeChars],
    ['activeTacticSummary', maxTacticSummaryChars],
  ];

  const structuredFieldLimits: ReadonlyArray<readonly [string, number]> = [
    ['matchSummary', maxMatchSummaryChars],
    ['journeySummary', maxJourneySummaryChars],
    ['journeyData', maxJourneySummaryChars],
  ];

  return function payloadSecurityGuard(req: Request, res: Response, next: NextFunction) {
    // 3. Payload guards for AI JSON endpoints (10 MB image cap, 10k-char context cap)
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      const body = req.body as Record<string, unknown>;

      // Single screenshot image cap
      if (typeof body.imageBase64 === 'string' && body.imageBase64.length > 0) {
        const bytes = estimateBase64DecodedBytes(body.imageBase64);
        if (bytes > maxImageBytes) {
          return res.status(413).json({
            error: `Image payload exceeds the ${Math.round(maxImageBytes / (1024 * 1024))} MB limit.`,
          });
        }
      }

      // Multi-image array cap
      if (Array.isArray(body.images)) {
        let totalImageBytes = 0;
        for (const img of body.images) {
          if (
            img &&
            typeof img === 'object' &&
            typeof (img as { base64?: unknown }).base64 === 'string'
          ) {
            totalImageBytes += estimateBase64DecodedBytes((img as { base64: string }).base64);
          }
        }
        if (totalImageBytes > maxImageBytes) {
          return res.status(413).json({
            error: `Attached images exceed the ${Math.round(maxImageBytes / (1024 * 1024))} MB limit.`,
          });
        }
      }

      // Strict per-field string character caps
      let aggregatePromptChars = 0;
      for (const [field, limit] of stringFieldLimits) {
        const value = body[field];
        if (typeof value === 'string') {
          if (value.length > limit) {
            return res.status(413).json({
              error: `Field "${field}" exceeds the ${limit.toLocaleString('en-US')}-character limit.`,
            });
          }
          aggregatePromptChars += value.length;
        }
      }

      // Strict per-field JSON/structured prompt caps
      for (const [field, limit] of structuredFieldLimits) {
        const value = body[field];
        if (value === undefined || value === null) continue;
        const charCount = measureStructuredFieldChars(value);
        if (charCount === null) {
          return res.status(400).json({
            error: `Field "${field}" could not be serialized.`,
          });
        }
        if (charCount > limit) {
          return res.status(413).json({
            error: `Field "${field}" exceeds the ${limit.toLocaleString('en-US')}-character limit.`,
          });
        }
        aggregatePromptChars += charCount;
      }

      // Raw history input cap
      if (Array.isArray(body.history)) {
        const historySerializedChars = measureStructuredFieldChars(body.history);
        if (historySerializedChars === null) {
          return res.status(400).json({
            error: 'Field "history" could not be serialized.',
          });
        }
        if (historySerializedChars > maxHistoryInputChars) {
          return res.status(413).json({
            error: `Field "history" exceeds the ${maxHistoryInputChars.toLocaleString('en-US')}-character limit.`,
          });
        }
        aggregatePromptChars += Math.min(
          measureHistoryTextChars(body.history),
          maxHistoryTotalChars,
        );
      }

      // Context cap (trim gracefully if over cap so large live contexts still succeed safely)
      for (const field of ['liveAppContext', 'importedFileContext', 'notes'] as const) {
        if (typeof body[field] === 'string') {
          if (body[field].length > maxContextChars) {
            body[field] = body[field].slice(0, maxContextChars);
          }
          aggregatePromptChars += (body[field] as string).length;
        }
      }

      // Aggregate prompt text budget across all text/JSON fields
      if (aggregatePromptChars > maxAggregatePromptChars) {
        return res.status(413).json({
          error: `Combined prompt text exceeds the ${maxAggregatePromptChars.toLocaleString('en-US')}-character limit.`,
        });
      }
    }

    return next();
  };
}

export function createSecurityGuard(options: SecurityGuardOptions = {}) {
  const preBodyGuard = createPreBodySecurityGuard(options);
  const payloadGuard = createPayloadSecurityGuard(options);

  return function securityGuard(req: Request, res: Response, next: NextFunction) {
    preBodyGuard(req, res, (err?: unknown) => {
      if (err !== undefined) {
        return next(err);
      }
      return payloadGuard(req, res, next);
    });
  };
}
