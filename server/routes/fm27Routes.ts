import express from 'express';
import { resolveFm27PatchLabel } from '../../src/utils/fm27SaveCompatibility.ts';
import { scrubRawCaPaTokens } from '../../src/utils/caPaPrivacy.ts';
import {
  AnalystAbortedError,
  AnalystOverloadError,
  AnalystTimeoutError,
  DEEP_MODEL_ID,
  formatFriendlyGeminiError,
  GeminiService,
  isQuotaRateLimitError,
  isRetiredGeminiModel,
  isTransientOverloadError,
} from '../geminiService.ts';
import {
  buildAnalyzeScreenshotSystemPrompt,
  buildJourneyReportSystemPrompt,
  buildMatchDebriefSystemPrompt,
  buildTacticalChatSystemPrompt,
  normalizePersona,
  parseOptionalCurrencySymbol,
  sanitizeCurrencySymbol,
  validateReasoningMode,
} from '../prompts.ts';
import {
  ANALYZE_SCREENSHOT_SCHEMA,
  buildJourneyReportSchema,
  buildMatchDebriefSchema,
  buildTacticalChatSchema,
} from '../schemas.ts';
import {
  MAX_CLUB_NAME_CHARS,
  MAX_HISTORY_TOTAL_CHARS,
  MAX_HISTORY_TURN_CHARS,
  MAX_JOURNEY_REPORT_PAYLOAD_CHARS,
  MAX_MATCH_DEBRIEF_PAYLOAD_CHARS,
  resolvePostHogHostOrigin,
} from '../config.ts';
import { compactJourneySummaryPayload, compactMatchDebriefPayload } from '../payloadCompactor.ts';
import {
  createPayloadSecurityGuard,
  createPreBodySecurityGuard,
} from '../middleware/securityGuard.ts';
import {
  buildClientErrorEvent,
  buildServerErrorEvent,
  getServerSentryRuntime,
  logServerError,
} from '../errorReporting.ts';
import type { ServerSentrySink } from '../sentryObservability.ts';
import {
  getUsageSummary,
  recordUsageEvent,
  sanitizeUsageEvent,
  type UsageEvent,
} from '../usageSignals.ts';
import { extractStructuredJsonObject, normalizeTacticalChatHistory } from '../jsonExtractor.ts';
import { attachServerAccuracyWarnings } from '../accuracyValidator.ts';
import { validateAiRouteResponseContract } from '../responseContract.ts';
import { mergeAnalystCitations } from '../../src/utils/analystCitations.ts';

const AI_KEY_MISSING_RESPONSE = {
  code: 'AI_KEY_MISSING',
  error: 'Live AI briefings are unavailable on this server right now.',
} as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null && typeof value === 'object' && !Array.isArray(value) && !Buffer.isBuffer(value)
  );
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value));
}

function findInvalidOptionalStringField(
  body: Record<string, unknown>,
  fields: readonly string[],
): string | null {
  for (const field of fields) {
    if (!isOptionalString(body[field])) {
      return field;
    }
  }
  return null;
}

const requireJsonObjectBody: express.RequestHandler = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      error: 'Request body must be a JSON object with Content-Type: application/json.',
    });
  }
  return next();
};

function stripBase64DataUriPrefix(raw: string): string {
  return raw.replace(/^data:[^;]+;base64,/i, '').trim();
}

function scrubCaPaInUnknown(value: unknown): unknown {
  if (typeof value === 'string') {
    return scrubRawCaPaTokens(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubCaPaInUnknown(item));
  }
  if (isPlainObject(value)) {
    const next: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      next[key] = scrubCaPaInUnknown(entry);
    }
    return next;
  }
  return value;
}

function createRequestAbortController(res: express.Response): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const onClose = (): void => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onClose);
  return {
    signal: controller.signal,
    cleanup: () => {
      res.off('close', onClose);
    },
  };
}

function sanitizeOptionalBuildField(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 40) return undefined;
  return trimmed;
}

function sanitizeOptionalContextField(raw: unknown, maxChars: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let stripped = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0x7f)) {
      stripped += raw[i];
    }
  }
  const cleaned = stripped.trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

export interface Fm27RoutesOptions {
  geminiService?: GeminiService;
  sentryRuntime?: ServerSentrySink;
  securityGuard?: express.RequestHandler;
  preBodySecurityGuard?: express.RequestHandler;
  payloadSecurityGuard?: express.RequestHandler;
}

type PromptPart = { text: string } | { inlineData: { mimeType: string; data: string } };
type PromptTurn = { role: 'user' | 'model'; parts: PromptPart[] };

function measurePromptPartsTextChars(parts: ReadonlyArray<PromptPart>): number {
  let total = 0;
  for (const part of parts) {
    if ('text' in part) {
      total += part.text.length;
    }
  }
  return total;
}

function measurePromptContentsTextChars(
  contents: ReadonlyArray<PromptTurn> | { parts: ReadonlyArray<PromptPart> },
  extraText?: string,
): number {
  let total = typeof extraText === 'string' ? extraText.length : 0;
  if ('parts' in contents) {
    total += measurePromptPartsTextChars(contents.parts);
  } else {
    for (const turn of contents) {
      total += measurePromptPartsTextChars(turn.parts);
    }
  }
  return total;
}

function collectCitationProseText(
  payload: Record<string, unknown>,
  fields: readonly string[],
): string | null {
  const chunks: string[] = [];
  for (const field of fields) {
    const value = payload[field];
    if (typeof value === 'string' && value.trim()) {
      chunks.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.trim()) {
          chunks.push(item);
        }
      }
    }
  }
  return chunks.length > 0 ? chunks.join('\n') : null;
}

export function createFm27Router(options: Fm27RoutesOptions = {}): express.Router {
  const router = express.Router();
  const gemini = options.geminiService ?? new GeminiService();
  const config = gemini.getConfig();
  const maxAggregatePromptChars = config.maxAggregatePromptChars;
  const imageJsonParser = express.json({ limit: '25mb' });
  const standardAiJsonParser = express.json({ limit: '128kb' });
  const clientErrorJsonParser = express.json({ limit: '128kb' });
  const usageJsonParser = express.json({ limit: '32kb' });
  const guardOptions = {
    hubAccessToken: config.hubAccessToken,
    maxImageBytes: config.maxImageBytes,
    maxContextChars: config.maxContextChars,
    maxHistoryTotalChars: config.maxHistoryTotalChars,
    maxAggregatePromptChars,
    rateLimitWindowMs: config.rateLimitWindowMs,
    rateLimitMaxRequests: config.rateLimitMaxRequests,
  };
  const passThroughGuard: express.RequestHandler = (_req, _res, next) => next();
  const preBodyGuard =
    options.preBodySecurityGuard ??
    (options.securityGuard ? passThroughGuard : createPreBodySecurityGuard(guardOptions));
  const payloadGuard =
    options.payloadSecurityGuard ??
    options.securityGuard ??
    createPayloadSecurityGuard(guardOptions);
  const usageSummaryGuard = options.preBodySecurityGuard ?? options.securityGuard ?? preBodyGuard;

  const rejectIfPromptOverBudget = (
    res: express.Response,
    contents: ReadonlyArray<PromptTurn> | { parts: ReadonlyArray<PromptPart> },
    extraText?: string,
  ): boolean => {
    const totalChars = measurePromptContentsTextChars(contents, extraText);
    if (totalChars > maxAggregatePromptChars) {
      res.status(413).json({
        error: `Combined prompt text exceeds the ${maxAggregatePromptChars.toLocaleString('en-US')}-character limit.`,
      });
      return true;
    }
    return false;
  };

  const logFailure = (
    req: express.Request,
    res: express.Response,
    error: unknown,
    status: number,
  ): void => {
    if (status < 500) return;
    logServerError(
      buildServerErrorEvent({
        requestId: res.locals.requestId as string | undefined,
        method: req.method,
        path: req.originalUrl,
        status,
        error,
        context: { scope: 'fm27Routes' },
      }),
      options.sentryRuntime ? { sentryRuntime: options.sentryRuntime } : undefined,
    );
  };

  const respondFailure = (
    req: express.Request,
    res: express.Response,
    error: unknown,
  ): express.Response => {
    if (error instanceof AnalystAbortedError || res.writableEnded || res.headersSent) {
      return res;
    }
    if (error instanceof AnalystTimeoutError) {
      logFailure(req, res, error, 504);
      return res.status(504).json({ error: error.message });
    }
    if (error instanceof AnalystOverloadError || isTransientOverloadError(error)) {
      const status =
        error instanceof AnalystOverloadError
          ? error.status
          : isQuotaRateLimitError(error)
            ? 429
            : 503;
      logFailure(req, res, error, status);
      return res.status(status).json({ error: formatFriendlyGeminiError(error) });
    }
    logFailure(req, res, error, 500);
    return res.status(500).json({ error: formatFriendlyGeminiError(error) });
  };

  router.get('/health', (_req, res) => {
    const activeModel =
      config.geminiModelOverride && !isRetiredGeminiModel(config.geminiModelOverride)
        ? config.geminiModelOverride
        : DEEP_MODEL_ID;
    res.json({
      status: 'ok',
      app: 'fm27-command-hub',
      hasGeminiKey: gemini.hasApiKey(),
      model: activeModel,
      fastModel: gemini.getFastModelId(),
      fallbackModel: config.fallbackModel,
      analystTimeoutMs: config.aiTimeoutMs,
      deepAnalystTimeoutMs: config.deepAiTimeoutMs,
      lastAiFailure: gemini.getLastUpstreamFailure(),
      telemetry: {
        posthogEnabled: Boolean(config.posthogApiKey),
        posthogHostOrigin: resolvePostHogHostOrigin(config.posthogHost),
        posthogHostMismatch: Boolean(config.posthogHostMismatchWarning),
        sentryEnabled: Boolean((options.sentryRuntime ?? getServerSentryRuntime())?.enabled),
        sentryRelease: config.sentryRelease ?? null,
      },
    });
  });

  router.post(
    '/fm27/client-error',
    preBodyGuard,
    clientErrorJsonParser,
    payloadGuard,
    (req, res) => {
      const report = (req.body as { report?: unknown } | undefined)?.report;
      if (!report || typeof report !== 'object' || Array.isArray(report)) {
        return res.status(400).json({ error: 'A structured error report is required.' });
      }
      let serialized = '';
      try {
        serialized = JSON.stringify(report);
      } catch {
        return res.status(400).json({ error: 'The error report could not be read.' });
      }
      if (serialized.length > 64_000) {
        return res.status(413).json({ error: 'The error report is too large.' });
      }
      const event = buildClientErrorEvent(report, {
        requestId: res.locals.requestId as string | undefined,
        method: req.method,
        path: req.path,
      });
      logServerError(event);
      return res.status(202).json({ ok: true, requestId: event.requestId });
    },
  );

  router.post('/fm27/usage', preBodyGuard, usageJsonParser, payloadGuard, (req, res) => {
    const events = (req.body as { events?: unknown } | undefined)?.events;
    if (!Array.isArray(events) || events.length === 0 || events.length > 20) {
      return res.status(400).json({ error: 'Send between 1 and 20 usage events.' });
    }
    let serialized = '';
    try {
      serialized = JSON.stringify(events);
    } catch {
      return res.status(400).json({ error: 'The usage events could not be read.' });
    }
    if (serialized.length > 8_000) {
      return res.status(413).json({ error: 'The usage events are too large.' });
    }

    const accepted = events
      .map((event) => sanitizeUsageEvent(event))
      .filter((event): event is UsageEvent => event !== null);
    if (accepted.length === 0) {
      return res.status(400).json({ error: 'No valid usage events were found.' });
    }
    for (const event of accepted) recordUsageEvent(event);
    return res.status(202).json({
      accepted: accepted.length,
      rejected: events.length - accepted.length,
    });
  });

  router.get('/fm27/usage-summary', usageSummaryGuard, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(getUsageSummary());
  });

  router.post(
    '/fm27/analyze-screenshot',
    preBodyGuard,
    imageJsonParser,
    requireJsonObjectBody,
    payloadGuard,
    async (req, res) => {
      try {
        const body = req.body as Record<string, unknown>;
        const invalidStringField = findInvalidOptionalStringField(body, [
          'imageBase64',
          'mimeType',
          'notes',
          'clubName',
        ]);
        if (invalidStringField) {
          return res.status(400).json({ error: `Field "${invalidStringField}" must be a string.` });
        }
        if (!isOptionalFiniteNumber(body.nextEventNumber)) {
          return res
            .status(400)
            .json({ error: 'Field "nextEventNumber" must be a finite number.' });
        }

        const {
          imageBase64,
          mimeType,
          notes,
          nextEventNumber,
          clubName,
          activeBuild,
          currencySymbol,
        } = body as {
          imageBase64?: string;
          mimeType?: string;
          notes?: string;
          nextEventNumber?: number;
          clubName?: string;
          activeBuild?: unknown;
          currencySymbol?: unknown;
        };

        if (!gemini.hasApiKey()) {
          logFailure(req, res, 'GEMINI_API_KEY is missing.', 500);
          return res.status(500).json(AI_KEY_MISSING_RESPONSE);
        }

        const eventNum = nextEventNumber || 1;
        const trimmedClubName = clubName?.trim();
        const targetClub =
          trimmedClubName && trimmedClubName !== '--' ? trimmedClubName : 'the managed club';
        const explicitCurrencySymbol = parseOptionalCurrencySymbol(currencySymbol);
        const systemPrompt = buildAnalyzeScreenshotSystemPrompt(targetClub, eventNum, {
          activeBuild: sanitizeOptionalBuildField(activeBuild),
          currencySymbol: explicitCurrencySymbol,
        });

        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> =
          [];

        if (imageBase64 && mimeType) {
          const normalizedImageData = stripBase64DataUriPrefix(imageBase64);
          if (normalizedImageData) {
            parts.push({
              inlineData: {
                mimeType,
                data: normalizedImageData,
              },
            });
          }
        }

        parts.push({
          text: `Analyze this FM27 screen / match update for ${targetClub} (Event #${eventNum}). User notes: "${notes || 'Extract match statistics, xG, ratings, and a plain-English tactical audit.'}"`,
        });

        if (rejectIfPromptOverBudget(res, { parts })) {
          return;
        }

        const requestAbort = createRequestAbortController(res);
        let response;
        try {
          response = await gemini.generateContent(
            {
              contents: { parts },
              config: {
                systemInstruction: systemPrompt,
                responseMimeType: 'application/json',
                responseSchema: ANALYZE_SCREENSHOT_SCHEMA,
              },
            },
            {
              reasoningMode: 'deep_high',
              abortSignal: requestAbort.signal,
              trace: {
                route: '/api/fm27/analyze-screenshot',
                traceId: res.locals.requestId as string | undefined,
              },
            },
          );
        } finally {
          requestAbort.cleanup();
        }
        if (requestAbort.signal.aborted || res.writableEnded || res.headersSent) {
          return;
        }

        const extracted = extractStructuredJsonObject(response.text ?? '');
        if (!extracted.ok) {
          logFailure(req, res, 'The Tactical Analyst returned malformed JSON.', 502);
          return res.status(502).json({
            error: 'The Tactical Analyst returned malformed JSON. Please retry.',
          });
        }
        const payload = extracted.value as Record<string, unknown>;
        const contractCheck = validateAiRouteResponseContract('analyze-screenshot', payload);
        if (!contractCheck.ok) {
          logFailure(req, res, contractCheck.error, 502);
          return res.status(502).json({ error: contractCheck.error });
        }
        payload.sourceCitations = mergeAnalystCitations(
          payload.sourceCitations,
          collectCitationProseText(payload, [
            'tacticalAuditSummary',
            'executiveBullets',
            'recommendedClicks',
            'defensiveWatchpoints',
            'headlineTitle',
            'outcomeMetric',
            'analysisMarkdown',
          ]),
        );
        attachServerAccuracyWarnings(payload, {
          route: '/api/fm27/analyze-screenshot',
          requestId: res.locals.requestId as string | undefined,
          expectedCurrencySymbol: explicitCurrencySymbol,
        });
        return res.json(payload);
      } catch (error: unknown) {
        return respondFailure(req, res, error);
      }
    },
  );

  router.post(
    '/fm27/tactical-chat',
    preBodyGuard,
    imageJsonParser,
    requireJsonObjectBody,
    payloadGuard,
    async (req, res) => {
      try {
        const body = req.body as Record<string, unknown>;
        const invalidStringField = findInvalidOptionalStringField(body, [
          'importedFileContext',
          'liveAppContext',
          'message',
          'clubName',
          'currentSaveDate',
        ]);
        if (invalidStringField) {
          return res.status(400).json({ error: `Field "${invalidStringField}" must be a string.` });
        }
        if (!isOptionalFiniteNumber(body.nextEventNumber)) {
          return res
            .status(400)
            .json({ error: 'Field "nextEventNumber" must be a finite number.' });
        }
        if (body.images !== undefined) {
          if (!Array.isArray(body.images)) {
            return res
              .status(400)
              .json({ error: 'Field "images" must be an array of image objects.' });
          }
          for (const img of body.images) {
            if (
              !isPlainObject(img) ||
              !isOptionalString(img.base64) ||
              !isOptionalString(img.mimeType) ||
              !isOptionalString(img.name)
            ) {
              return res.status(400).json({
                error: 'Each entry in "images" must be a plain object with string fields.',
              });
            }
          }
        }

        const {
          message,
          history,
          images,
          importedFileContext,
          liveAppContext,
          reasoningMode,
          persona,
          nextEventNumber,
          currentSaveDate,
          clubName,
          activeBuild,
          fmsaveVersion,
          currencySymbol,
          isFmSaveImport,
        } = body as {
          message?: string;
          history?: Array<{ role: 'user' | 'assistant'; text: string }>;
          images?: Array<{ base64?: string; mimeType?: string; name?: string }>;
          importedFileContext?: string;
          liveAppContext?: string;
          reasoningMode?: unknown;
          persona?: string;
          nextEventNumber?: number;
          currentSaveDate?: string;
          clubName?: string;
          activeBuild?: unknown;
          fmsaveVersion?: unknown;
          currencySymbol?: unknown;
          isFmSaveImport?: unknown;
        };

        const validatedReasoningMode = validateReasoningMode(reasoningMode);
        if (!validatedReasoningMode.ok) {
          return res.status(400).json({ error: validatedReasoningMode.error });
        }
        const resolvedReasoningMode = validatedReasoningMode.value;

        if (!gemini.hasApiKey()) {
          logFailure(req, res, 'GEMINI_API_KEY is missing.', 500);
          return res.status(500).json(AI_KEY_MISSING_RESPONSE);
        }

        const eventNum = nextEventNumber || 1;
        const targetClub = clubName && clubName !== '--' ? clubName : 'the manager’s club';
        const resolvedBuild = sanitizeOptionalBuildField(activeBuild);
        const explicitCurrencySymbol = parseOptionalCurrencySymbol(currencySymbol);
        const promptCurrencySymbol =
          currencySymbol === '' ? '' : sanitizeCurrencySymbol(currencySymbol);

        const sanitizedLiveAppContext =
          typeof liveAppContext === 'string' ? scrubRawCaPaTokens(liveAppContext) : liveAppContext;
        const sanitizedImportedFileContext =
          typeof importedFileContext === 'string'
            ? scrubRawCaPaTokens(importedFileContext)
            : importedFileContext;

        const systemPrompt = buildTacticalChatSystemPrompt({
          targetClub,
          persona: normalizePersona(persona),
          reasoningMode: resolvedReasoningMode,
          liveAppContext: sanitizedLiveAppContext,
          activeBuild: resolvedBuild,
          fmsaveVersion: sanitizeOptionalBuildField(fmsaveVersion),
          currencySymbol: promptCurrencySymbol,
        });

        const contents: Array<{
          role: 'user' | 'model';
          parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
        }> = [];

        const normalizedHistory = normalizeTacticalChatHistory(history, 6, {
          maxTurnChars: MAX_HISTORY_TURN_CHARS,
          maxTotalChars: MAX_HISTORY_TOTAL_CHARS,
        });
        for (const item of normalizedHistory) {
          contents.push({
            role: item.role,
            parts: item.parts.map((part) => ({
              text: scrubRawCaPaTokens(part.text),
            })),
          });
        }

        const currentTurnParts: Array<
          { text: string } | { inlineData: { mimeType: string; data: string } }
        > = [];

        if (sanitizedImportedFileContext && sanitizedImportedFileContext.trim().length > 0) {
          currentTurnParts.push({
            text: `NEWLY ATTACHED / IMPORTED FM27 SAVE OR EXPORT PAYLOAD ON THIS TURN:\n${sanitizedImportedFileContext}`,
          });
        }

        if (Array.isArray(images)) {
          for (const img of images) {
            if (img.base64 && img.mimeType) {
              const normalizedImageData = stripBase64DataUriPrefix(img.base64);
              if (normalizedImageData) {
                currentTurnParts.push({
                  inlineData: {
                    mimeType: img.mimeType,
                    data: normalizedImageData,
                  },
                });
              }
            }
          }
        }

        currentTurnParts.push({
          text: `Manager's Current Message / Tactical Question / Submission (Current In-Game Date: ${currentSaveDate || '--'} | Next Chronicle Event #${eventNum}):\n${
            message ||
            "Analyze the attached FM27 save / file(s) / screenshot(s) against the club's active tactic and any active manager playbook, update everything possible, and produce a complete tactical & squad plan from the current in-game date."
          }`,
        });

        contents.push({
          role: 'user',
          parts: currentTurnParts,
        });

        if (rejectIfPromptOverBudget(res, contents, sanitizedLiveAppContext)) {
          return;
        }

        const isDeepSaveImportTurn =
          isFmSaveImport === true &&
          (resolvedReasoningMode === 'deep_high' || resolvedReasoningMode === 'max_xhigh');

        const requestAbort = createRequestAbortController(res);
        let response;
        try {
          response = await gemini.generateContent(
            {
              contents,
              config: {
                systemInstruction: systemPrompt,
                responseMimeType: 'application/json',
                responseSchema: buildTacticalChatSchema(resolvedBuild),
              },
            },
            {
              reasoningMode: resolvedReasoningMode,
              ...(isDeepSaveImportTurn ? { primaryTimeoutCapMs: 19_000 } : {}),
              abortSignal: requestAbort.signal,
              trace: {
                route: '/api/fm27/tactical-chat',
                traceId: res.locals.requestId as string | undefined,
              },
            },
          );
        } finally {
          requestAbort.cleanup();
        }
        if (requestAbort.signal.aborted || res.writableEnded || res.headersSent) {
          return;
        }

        const extracted = extractStructuredJsonObject(response.text ?? '');
        if (!extracted.ok) {
          logFailure(req, res, 'The Tactical Analyst returned malformed JSON.', 502);
          return res.status(502).json({
            error: 'The Tactical Analyst returned malformed JSON. Please retry.',
          });
        }
        const payload = extracted.value as Record<string, unknown>;
        const contractCheck = validateAiRouteResponseContract('tactical-chat', payload);
        if (!contractCheck.ok) {
          logFailure(req, res, contractCheck.error, 502);
          return res.status(502).json({ error: contractCheck.error });
        }
        payload.sourceCitations = mergeAnalystCitations(
          payload.sourceCitations,
          collectCitationProseText(payload, [
            'analysisMarkdown',
            'immediateClicks',
            'chronicleTitle',
            'chronicleOutcomeMetric',
          ]),
        );
        attachServerAccuracyWarnings(payload, {
          route: '/api/fm27/tactical-chat',
          requestId: res.locals.requestId as string | undefined,
          expectedCurrencySymbol: explicitCurrencySymbol,
        });
        if (response.failoverUsed) {
          payload.failoverUsed = true;
        }
        return res.json(payload);
      } catch (error: unknown) {
        return respondFailure(req, res, error);
      }
    },
  );

  router.post(
    '/fm27/match-debrief',
    preBodyGuard,
    standardAiJsonParser,
    requireJsonObjectBody,
    payloadGuard,
    async (req, res) => {
      try {
        const body = req.body as Record<string, unknown>;
        if (!isOptionalString(body.clubName)) {
          return res.status(400).json({ error: 'Field "clubName" must be a string.' });
        }
        if (body.matchSummary !== undefined && !isPlainObject(body.matchSummary)) {
          return res.status(400).json({ error: 'Field "matchSummary" must be a plain object.' });
        }

        const {
          clubName,
          matchSummary,
          activeShape,
          activeTacticSummary,
          activeBuild,
          divisionLevel,
          squadProfileSummary,
          activePlaybookRules,
        } = body as {
          clubName?: string;
          matchSummary?: Record<string, unknown>;
          activeShape?: unknown;
          activeTacticSummary?: unknown;
          activeBuild?: unknown;
          divisionLevel?: unknown;
          squadProfileSummary?: unknown;
          activePlaybookRules?: unknown;
        };

        if (!gemini.hasApiKey()) {
          logFailure(req, res, 'GEMINI_API_KEY is missing.', 500);
          return res.status(500).json(AI_KEY_MISSING_RESPONSE);
        }

        const targetClub = clubName && clubName !== '--' ? clubName : 'the managed club';
        const resolvedBuild = sanitizeOptionalBuildField(activeBuild);
        const explicitCurrencySymbol = parseOptionalCurrencySymbol(body.currencySymbol);
        const patchLabel = resolveFm27PatchLabel(resolvedBuild);
        const normalizedActiveShape = sanitizeOptionalContextField(activeShape, 100);
        const normalizedActiveTacticSummary = sanitizeOptionalContextField(
          activeTacticSummary,
          4_000,
        );
        const normalizedDivisionLevel = sanitizeOptionalContextField(divisionLevel, 300);
        const normalizedSquadProfileSummary = sanitizeOptionalContextField(
          squadProfileSummary,
          600,
        );
        const normalizedActivePlaybookRules = sanitizeOptionalContextField(
          activePlaybookRules,
          1_000,
        );
        const hasTacticContext = Boolean(normalizedActiveShape || normalizedActiveTacticSummary);

        const systemPrompt = buildMatchDebriefSystemPrompt(targetClub, {
          activeBuild: resolvedBuild,
          currencySymbol: explicitCurrencySymbol,
        });
        const debriefPayload: Record<string, unknown> = {
          clubName: targetClub,
          ...(normalizedActiveShape ? { activeShape: normalizedActiveShape } : {}),
          ...(normalizedActiveTacticSummary
            ? { activeTacticRoles: normalizedActiveTacticSummary }
            : {}),
          ...(normalizedDivisionLevel ? { divisionLevel: normalizedDivisionLevel } : {}),
          ...(normalizedSquadProfileSummary
            ? { squadProfileSummary: normalizedSquadProfileSummary }
            : {}),
          ...(normalizedActivePlaybookRules
            ? { activePlaybookRules: normalizedActivePlaybookRules }
            : {}),
          match: matchSummary || {},
        };
        const scrubbedDebriefPayload = scrubCaPaInUnknown(debriefPayload) as Record<
          string,
          unknown
        >;
        const compactPayload = scrubRawCaPaTokens(
          compactMatchDebriefPayload(scrubbedDebriefPayload, MAX_MATCH_DEBRIEF_PAYLOAD_CHARS),
        );

        const debriefPromptLead = hasTacticContext
          ? `Generate a structured FM27 ${patchLabel} Post-Match Tactical Debrief for this match. Strictly reference ONLY the club's actual formation and IP/OOP roles provided in activeShape / activeTacticRoles (never invent roles the club does not use):`
          : `Generate a structured FM27 ${patchLabel} Post-Match Tactical Debrief for this match. No tactic formation or role blueprint was provided for this save, so analyze the match metrics directly without inventing a formation or specific IP/OOP roles:`;

        const debriefContents: PromptTurn[] = [
          {
            role: 'user',
            parts: [
              {
                text: `${debriefPromptLead}\n${compactPayload}`,
              },
            ],
          },
        ];

        if (rejectIfPromptOverBudget(res, debriefContents)) {
          return;
        }

        const requestAbort = createRequestAbortController(res);
        let response;
        try {
          response = await gemini.generateContent(
            {
              contents: debriefContents,
              config: {
                systemInstruction: systemPrompt,
                responseMimeType: 'application/json',
                responseSchema: buildMatchDebriefSchema({
                  hasTacticContext,
                  activeBuild: resolvedBuild,
                }),
              },
            },
            {
              reasoningMode: 'fast_lite',
              abortSignal: requestAbort.signal,
              trace: {
                route: '/api/fm27/match-debrief',
                traceId: res.locals.requestId as string | undefined,
              },
            },
          );
        } finally {
          requestAbort.cleanup();
        }
        if (requestAbort.signal.aborted || res.writableEnded || res.headersSent) {
          return;
        }

        const extracted = extractStructuredJsonObject(response.text ?? '');
        if (!extracted.ok) {
          logFailure(req, res, 'The Tactical Analyst returned malformed debrief JSON.', 502);
          return res.status(502).json({
            error: 'The Tactical Analyst returned malformed debrief JSON.',
          });
        }
        const payload = extracted.value as Record<string, unknown>;
        const contractCheck = validateAiRouteResponseContract('match-debrief', payload);
        if (!contractCheck.ok) {
          logFailure(req, res, contractCheck.error, 502);
          return res.status(502).json({ error: contractCheck.error });
        }
        payload.sourceCitations = mergeAnalystCitations(
          payload.sourceCitations,
          collectCitationProseText(payload, [
            'headlineVerdict',
            'xgAndExecutionAudit',
            'primaryTacticalFlaws',
            'subOptimalRoleCombinations',
            'inGameAdjustmentRecommendations',
            'analysisMarkdown',
          ]),
        );
        attachServerAccuracyWarnings(payload, {
          route: '/api/fm27/match-debrief',
          requestId: res.locals.requestId as string | undefined,
          expectedCurrencySymbol: explicitCurrencySymbol,
        });
        return res.json(payload);
      } catch (error: unknown) {
        return respondFailure(req, res, error);
      }
    },
  );

  router.post(
    '/fm27/journey-report',
    preBodyGuard,
    standardAiJsonParser,
    requireJsonObjectBody,
    payloadGuard,
    async (req, res) => {
      try {
        const body = req.body as Record<string, unknown>;
        if (!isOptionalString(body.clubName)) {
          return res.status(400).json({ error: 'Field "clubName" must be a string.' });
        }
        const rawJourneySummary = body.journeySummary ?? body.journeyData;
        if (!isPlainObject(rawJourneySummary)) {
          return res.status(400).json({
            error: 'journeySummary object is required to generate an AI Journey Briefing.',
          });
        }
        const journeySummary = rawJourneySummary;
        const rawClubName =
          (body.clubName as string | undefined) ??
          (typeof journeySummary.clubName === 'string' ? journeySummary.clubName : undefined);
        const clubName =
          typeof rawClubName === 'string' ? rawClubName.slice(0, MAX_CLUB_NAME_CHARS) : undefined;

        if (!gemini.hasApiKey()) {
          logFailure(req, res, 'GEMINI_API_KEY is missing.', 500);
          return res.status(500).json(AI_KEY_MISSING_RESPONSE);
        }

        const targetClub = clubName && clubName !== '--' ? clubName : 'the managed club';
        const resolvedBuild = sanitizeOptionalBuildField(body.activeBuild);
        const explicitCurrencySymbol = parseOptionalCurrencySymbol(body.currencySymbol);
        const promptCurrencySymbol =
          body.currencySymbol === '' ? '' : sanitizeCurrencySymbol(body.currencySymbol);
        const patchLabel = resolveFm27PatchLabel(resolvedBuild);
        const systemPrompt = buildJourneyReportSystemPrompt(targetClub, {
          activeBuild: resolvedBuild,
          currencySymbol: promptCurrencySymbol,
        });
        const scrubbedJourneySummary = scrubCaPaInUnknown(journeySummary) as Record<
          string,
          unknown
        >;
        const compactPayload = scrubRawCaPaTokens(
          compactJourneySummaryPayload(scrubbedJourneySummary, MAX_JOURNEY_REPORT_PAYLOAD_CHARS),
        );

        const journeyContents: PromptTurn[] = [
          {
            role: 'user',
            parts: [
              {
                text: `Generate a structured FM27 ${patchLabel} Executive Save-to-Save Journey Briefing from this verified career diff payload:\n${compactPayload}`,
              },
            ],
          },
        ];

        if (rejectIfPromptOverBudget(res, journeyContents)) {
          return;
        }

        const requestAbort = createRequestAbortController(res);
        let response;
        try {
          response = await gemini.generateContent(
            {
              contents: journeyContents,
              config: {
                systemInstruction: systemPrompt,
                responseMimeType: 'application/json',
                responseSchema: buildJourneyReportSchema(resolvedBuild),
              },
            },
            {
              reasoningMode: 'deep_high',
              abortSignal: requestAbort.signal,
              trace: {
                route: '/api/fm27/journey-report',
                traceId: res.locals.requestId as string | undefined,
              },
            },
          );
        } finally {
          requestAbort.cleanup();
        }
        if (requestAbort.signal.aborted || res.writableEnded || res.headersSent) {
          return;
        }

        const extracted = extractStructuredJsonObject(response.text ?? '');
        if (!extracted.ok) {
          logFailure(
            req,
            res,
            'The Tactical Analyst returned malformed Journey Briefing JSON.',
            502,
          );
          return res.status(502).json({
            error: 'The Tactical Analyst returned malformed Journey Briefing JSON.',
          });
        }
        const rawBriefing = extracted.value as Record<string, unknown>;
        const contractCheck = validateAiRouteResponseContract('journey-report', rawBriefing);
        if (!contractCheck.ok) {
          logFailure(req, res, contractCheck.error, 502);
          return res.status(502).json({ error: contractCheck.error });
        }
        const normalizedBriefing: Record<string, unknown> = {
          ...rawBriefing,
          sourceCitations: mergeAnalystCitations(
            rawBriefing.sourceCitations,
            collectCitationProseText(rawBriefing, [
              'headline',
              'journeyArc',
              'whatImproved',
              'whatWorsened',
              'thingsToNote',
              'tacticalEvolution',
              'governanceAndPromisesAudit',
              'priorityNextActions',
            ]),
          ),
        };
        attachServerAccuracyWarnings(normalizedBriefing, {
          route: '/api/fm27/journey-report',
          requestId: res.locals.requestId as string | undefined,
          expectedCurrencySymbol: explicitCurrencySymbol,
        });
        const journeyPayload: Record<string, unknown> = {
          ...normalizedBriefing,
          briefing: normalizedBriefing,
        };
        return res.json(journeyPayload);
      } catch (error: unknown) {
        return respondFailure(req, res, error);
      }
    },
  );

  // Router-level JSON formatter for body-parser 413 / 400 errors (covers standalone mounts too)
  router.use(
    (
      err: {
        type?: string;
        status?: number;
        statusCode?: number;
        name?: string;
      },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (res.headersSent) {
        return next(err);
      }
      const requestId = res.locals.requestId as string | undefined;
      if (
        err &&
        (err.type === 'entity.too.large' ||
          err.status === 413 ||
          err.statusCode === 413 ||
          err.name === 'PayloadTooLargeError')
      ) {
        return res.status(413).json({
          error: 'Request payload exceeds the maximum allowed size for this endpoint.',
          ...(requestId ? { requestId } : {}),
        });
      }
      if (err && err.type === 'entity.parse.failed') {
        return res.status(400).json({
          error: 'Malformed JSON request body. Please retry the request.',
          ...(requestId ? { requestId } : {}),
        });
      }
      return next(err);
    },
  );

  return router;
}
