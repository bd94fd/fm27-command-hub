/**
 * Safe JSON API response parser and FM27 reader-note sanitizer.
 * Guarantees that HTML error pages (e.g. proxy 504/502/404 `<!doctype html>`)
 * never surface raw `Unexpected token '<'` parse exceptions in the UI.
 */

export type ApiFailureKind = 'http' | 'non-json' | 'network';

export interface ApiResponseErrorOptions {
  status: number;
  kind: ApiFailureKind;
  retryable: boolean;
  isHtml?: boolean;
  reason?: string;
  code?: string;
}

/** Typed API failure carrying the exact HTTP status so the UI can explain it. */
export class ApiResponseError extends Error {
  readonly status: number;
  readonly kind: ApiFailureKind;
  readonly retryable: boolean;
  readonly isHtml: boolean;
  readonly reason: string;
  readonly code?: string;

  constructor(message: string, options: ApiResponseErrorOptions) {
    super(message);
    this.name = 'ApiResponseError';
    this.status = options.status;
    this.kind = options.kind;
    this.retryable = options.retryable;
    this.isHtml = options.isHtml ?? false;
    this.reason = options.reason || message;
    this.code = options.code;
  }
}

function shortenReason(text: string, max = 180): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  if (!oneLine) return '';
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/** What the user is told when a request fails because the device has no signal. */
export const OFFLINE_FAILURE_REASON = 'no connection on this device';

function isDeviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Builds a short, human-readable "HTTP <status>: <reason>" description.
 * Pass `isOffline` to override the browser probe, for tests.
 */
export function describeApiFailure(err: unknown, options: { isOffline?: boolean } = {}): string {
  const offline = options.isOffline ?? isDeviceOffline();
  if (err instanceof ApiResponseError) {
    if (err.kind === 'network' || err.status <= 0) {
      // "Network error: Failed to fetch" is meaningless to someone in a tunnel.
      return offline ? OFFLINE_FAILURE_REASON : `Network error: ${shortenReason(err.reason)}`;
    }
    return `HTTP ${err.status}: ${shortenReason(err.reason)}`;
  }
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (offline && /failed to fetch|networkerror|load failed/i.test(message)) {
    return OFFLINE_FAILURE_REASON;
  }
  return shortenReason(message) || 'Unknown network error';
}

/** True when retrying (Fast Analyst / offline fallback) can plausibly succeed. */
export function isRecoverableAnalystFailure(err: unknown): boolean {
  if (err instanceof ApiResponseError) {
    return err.retryable || err.isHtml || err.kind === 'non-json' || isRetryableStatus(err.status);
  }
  const message = err instanceof Error ? err.message : String(err ?? '');
  return /failed to fetch|networkerror|load failed|unexpected non-json|timed out|timeout|aborted|\b(?:429|500|502|503|504)\b/i.test(
    message,
  );
}

/** Normalizes a rejected fetch / thrown value into an ApiResponseError. */
export function toApiResponseError(err: unknown): ApiResponseError {
  if (err instanceof ApiResponseError) return err;
  const message = err instanceof Error ? err.message : String(err ?? '');
  const reason = shortenReason(message) || 'The request could not reach the server.';
  return new ApiResponseError(`Network error: ${reason}`, {
    status: 0,
    kind: 'network',
    retryable: true,
    reason,
  });
}

export async function parseJsonApiResponse<T = Record<string, unknown>>(
  res: Response,
  fallbackError = 'Request failed. Please try again.',
): Promise<T> {
  const rawText = await res.text();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const looksLikeHtml =
    contentType.includes('text/html') || /^\s*<(?:!doctype|html|head|body)\b/i.test(rawText);
  const isJsonContentType = contentType.includes('application/json');

  let parsed: unknown = null;
  if (!looksLikeHtml && rawText.trim().length > 0) {
    if (isJsonContentType || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }
  }

  if (!res.ok) {
    const status = res.status;
    const retryable = isRetryableStatus(status);
    const serverErr =
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'string'
        ? shortenReason((parsed as { error: string }).error)
        : '';
    const serverCode =
      parsed &&
      typeof parsed === 'object' &&
      'code' in parsed &&
      typeof (parsed as { code?: unknown }).code === 'string'
        ? (parsed as { code: string }).code.trim() || undefined
        : undefined;

    if (serverErr) {
      throw new ApiResponseError(`HTTP ${status}: ${serverErr}`, {
        status,
        kind: 'http',
        retryable,
        reason: serverErr,
        code: serverCode,
      });
    }

    if (status === 504) {
      const reason =
        'The Tactical Analyst timed out waiting for a response. Please try again with a shorter prompt.';
      throw new ApiResponseError(`HTTP 504: ${reason}`, {
        status,
        kind: 'http',
        retryable: true,
        reason,
      });
    }
    if (status === 404) {
      const reason =
        'The requested API endpoint could not be reached. Please refresh and try again.';
      throw new ApiResponseError(`HTTP 404: ${reason}`, {
        status,
        kind: 'http',
        retryable: false,
        reason,
      });
    }
    if (status === 413) {
      const reason =
        'The request payload was too large. Try removing large attachments and sending again.';
      throw new ApiResponseError(`HTTP 413: ${reason}`, {
        status,
        kind: 'http',
        retryable: false,
        reason,
      });
    }
    if (looksLikeHtml) {
      const reason =
        'The server returned an HTML error page instead of JSON. Please retry in a moment.';
      throw new ApiResponseError(`HTTP ${status}: ${reason}`, {
        status,
        kind: 'http',
        retryable: true,
        isHtml: true,
        reason,
      });
    }
    throw new ApiResponseError(`HTTP ${status}: ${fallbackError}`, {
      status,
      kind: 'http',
      retryable,
      reason: fallbackError,
      code: serverCode,
    });
  }

  if (looksLikeHtml || !isJsonContentType || parsed === null) {
    const reason = looksLikeHtml
      ? 'The server returned an HTML page instead of JSON.'
      : 'The server response was not valid JSON.';
    throw new ApiResponseError(
      `Received an unexpected non-JSON response from the server (HTTP ${res.status}). Please retry in a moment.`,
      {
        status: res.status,
        kind: 'non-json',
        retryable: true,
        isHtml: looksLikeHtml,
        reason,
      },
    );
  }

  return parsed as T;
}

export type AiErrorSurface = 'analyst' | 'match-debrief' | 'journey';

const LEGACY_MISSING_KEY_RE =
  /GEMINI_API_KEY|VITE_GEMINI_API_KEY|not configured|API key|env(?:ironment)?\s+variables?/i;

const INTERNAL_ENV_VAR_RE =
  /\b(?:GEMINI_API_KEY|VITE_GEMINI_API_KEY|HUB_ACCESS_TOKEN|process\.env(?:\.[A-Z0-9_]+)?)\b/gi;

function extractErrorCode(err: unknown): string | undefined {
  if (err instanceof ApiResponseError) return err.code;
  if (err && typeof err === 'object' && 'code' in err) {
    const rawCode = (err as { code?: unknown }).code;
    if (typeof rawCode === 'string' && rawCode.trim()) return rawCode.trim();
  }
  return undefined;
}

function extractRawErrorMessage(err: unknown): string {
  if (err instanceof ApiResponseError) return err.reason || err.message;
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'error' in err) {
    const rawError = (err as { error?: unknown }).error;
    if (typeof rawError === 'string') return rawError;
  }
  return typeof err === 'string' ? err : '';
}

/**
 * Matches both structured `code === 'AI_KEY_MISSING'` payloads and legacy
 * missing-key error strings so offline fallback detection remains compatible.
 */
export function isMissingAiKeyError(err: unknown): boolean {
  if (extractErrorCode(err) === 'AI_KEY_MISSING') return true;
  const raw = extractRawErrorMessage(err);
  if (LEGACY_MISSING_KEY_RE.test(raw)) return true;
  if (err instanceof ApiResponseError && LEGACY_MISSING_KEY_RE.test(err.message)) {
    return true;
  }
  return false;
}

/**
 * Maps missing-key, rate-limit, timeout, network, and server errors into
 * plain-language user copy with zero internal variable names.
 */
export function formatAiErrorMessage(
  err: unknown,
  options: { surface?: AiErrorSurface; isOffline?: boolean } = {},
): string {
  const surface = options.surface ?? 'analyst';
  const offline = options.isOffline ?? isDeviceOffline();
  const raw = extractRawErrorMessage(err).trim();
  const status =
    err instanceof ApiResponseError
      ? err.status
      : err &&
          typeof err === 'object' &&
          'status' in err &&
          typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : undefined;
  const isNetwork =
    (err instanceof ApiResponseError && (err.kind === 'network' || err.status <= 0)) ||
    /failed to fetch|networkerror|load failed|network request failed/i.test(raw);

  if (isNetwork) {
    return offline
      ? 'You appear to be offline. Reconnect to the internet and try again.'
      : 'Could not reach the AI service. Check your connection and try again.';
  }

  if (isMissingAiKeyError(err)) {
    if (surface === 'match-debrief') {
      return 'Live AI Match Debriefs are unavailable on this server right now. You can review the Playbook audit below or try again later.';
    }
    if (surface === 'journey') {
      return 'Live AI Journey Briefings are unavailable on this server right now. Try again later once live AI is configured.';
    }
    return 'Live AI Analyst is unavailable on this server right now.';
  }

  if (
    status === 401 ||
    /\bHTTP\s*401\b|\bunauthorized\b|(?:invalid|missing|required)\s+(?:hub\s+)?access\s+token|access\s+token\s+(?:required|invalid|rejected|missing)/i.test(
      raw,
    )
  ) {
    if (surface === 'match-debrief') {
      return 'A valid Hub access token is required for Live AI Match Debriefs. Try again to enter the token from your Hub host, or review the Playbook audit below.';
    }
    if (surface === 'journey') {
      return 'A valid Hub access token is required for Live AI Journey Briefings. Try again to enter the token from your Hub host.';
    }
    return 'A valid Hub access token is required to use Live AI Analyst. Try again to enter the token from your Hub host.';
  }

  if (status === 404) {
    if (surface === 'match-debrief') {
      return 'Live AI Match Debriefs are unavailable on this preview host. You can still review the Playbook audit below.';
    }
    if (surface === 'journey') {
      return 'Live AI Journey Briefings are unavailable on this preview host.';
    }
    return 'Live AI Analyst is unavailable on this preview host.';
  }

  if (
    status === 429 ||
    status === 503 ||
    /rate limit|quota|too many requests|overloaded|service unavailable|\b429\b|\b503\b/i.test(raw)
  ) {
    return 'The AI service is busy right now. Wait a moment and try again.';
  }

  if (status === 504 || status === 408 || /timed out|timeout|\b504\b|\b408\b/i.test(raw)) {
    return 'The AI request timed out before finishing. Try again in a moment.';
  }

  if (status === 413) {
    return 'This request is too large to send. Remove large attachments or shorten the prompt and try again.';
  }

  if (
    (err instanceof ApiResponseError && (err.isHtml || err.kind === 'non-json')) ||
    status === 502
  ) {
    return 'The server returned an unexpected response. Wait a moment and try again.';
  }

  const isJsRuntimeError =
    err instanceof TypeError ||
    err instanceof ReferenceError ||
    err instanceof RangeError ||
    err instanceof SyntaxError ||
    /\b(?:TypeError|ReferenceError|RangeError|SyntaxError)\b|cannot read propert|cannot set propert|is not a function|is not iterable|undefined is not|null is not|cannot destructure|maximum call stack/i.test(
      raw,
    );

  if (!isJsRuntimeError) {
    const sanitized = shortenReason(
      raw
        .replace(/^HTTP\s+\d{3}:\s*/i, '')
        .replace(INTERNAL_ENV_VAR_RE, 'server configuration')
        .replace(/\s*in your \.env file[^.]*\.?/gi, ''),
    );

    if (sanitized && !/^network error:/i.test(sanitized)) {
      return /[.!?]$/.test(sanitized) ? sanitized : `${sanitized}.`;
    }
  }

  if (surface === 'match-debrief') {
    return 'Live AI Match Debrief could not complete this request. Try again in a moment.';
  }
  if (surface === 'journey') {
    return 'Live AI Journey Briefing could not complete this request. Try again in a moment.';
  }
  return 'Live AI Analyst could not complete this request.';
}

export interface AnalystFallbackNoticeOptions {
  hasLoadedSave?: boolean;
  isOffline?: boolean;
  stage?: 'retrying_fast' | 'fast_answered' | 'offline_fallback';
  primaryModeLabel?: string;
  attachedImageCount?: number;
}

/**
 * Formats a short, plain-language reason for offline briefing notes without
 * HTTP status codes, raw network prefixes, API key mentions, or static preview jargon.
 */
export function formatOfflineFallbackReason(
  err: unknown,
  options: { isOffline?: boolean } = {},
): string {
  const plain = formatAiErrorMessage(err, {
    surface: 'analyst',
    isOffline: options.isOffline,
  });
  if (/you appear to be offline/i.test(plain)) {
    return 'You appear to be offline';
  }
  if (/could not reach the ai service/i.test(plain)) {
    return 'Could not reach Live AI Analyst right now';
  }
  if (/access token is required/i.test(plain)) {
    return 'A valid Hub access token is required for Live AI Analyst';
  }
  if (/busy right now/i.test(plain)) {
    return 'Live AI Analyst is busy right now';
  }
  if (/timed out/i.test(plain)) {
    return 'Live AI Analyst timed out';
  }
  return 'Live AI Analyst is unavailable right now';
}

/**
 * Formats user-facing Analyst fallback banners using plain language built on
 * `formatAiErrorMessage` so HTTP codes, API key internals, and preview-host
 * jargon never appear in the UI.
 */
export function formatAnalystFallbackNotice(
  err: unknown,
  options: AnalystFallbackNoticeOptions = {},
): string {
  const stage = options.stage ?? 'offline_fallback';
  const primaryModeLabel = options.primaryModeLabel || 'Deep Analyst';
  const lead = formatOfflineFallbackReason(err, { isOffline: options.isOffline });

  if (stage === 'retrying_fast') {
    return `${primaryModeLabel} could not finish (${lead.toLowerCase()}). Retrying with Fast Co-Pilot…`;
  }
  if (stage === 'fast_answered') {
    return `${primaryModeLabel} could not finish. Fast Co-Pilot answered instead.`;
  }

  const localSource = options.hasLoadedSave
    ? 'Answered locally using your saved club data.'
    : 'Answered locally from the FM27 Playbook.';
  const imageCount =
    typeof options.attachedImageCount === 'number' && options.attachedImageCount > 0
      ? Math.floor(options.attachedImageCount)
      : 0;
  const screenshotNote =
    imageCount > 0
      ? imageCount === 1
        ? ' Attached screenshot cannot be inspected offline.'
        : ` Attached screenshots (${imageCount}) cannot be inspected offline.`
      : '';
  return `${lead}. ${localSource}${screenshotNote}`;
}

/**
 * Strips verbose external GitHub issue URLs and fmsave boilerplate from reader
 * warnings so the workspace displays concise, human-readable FM27 reader notes.
 */
export function sanitizeReaderNote(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    // Remove "Please report it at https://github.com/... with the output of fmsave validate."
    .replace(
      /\s*Please report (?:it|this) at https?:\/\/\S+(?:\s+with the output of[^.]*)?\.?/gi,
      '',
    )
    // Remove any remaining raw GitHub or http(s) URLs
    .replace(/\s*\(?https?:\/\/[^\s)]+\)?/gi, '')
    // Collapse whitespace & stray trailing punctuation
    .replace(/\s{2,}/g, ' ')
    .replace(/\.\s*\./g, '.')
    .trim();

  if (text.length > 220) {
    text = `${text.slice(0, 217).trimEnd()}…`;
  }
  return text;
}

export function sanitizeReaderNotes(notes: string[] | undefined | null): string[] {
  if (!Array.isArray(notes) || notes.length === 0) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of notes) {
    const clean = sanitizeReaderNote(item);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      cleaned.push(clean);
    }
  }
  return cleaned;
}
