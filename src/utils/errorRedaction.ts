/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared redaction for error reports and structured logs. The rule is simple:
 * keep the failure shape, remove secrets, save files, player data and large
 * blobs before anything is logged or copied.
 */

const SENSITIVE_KEY_PATTERN =
  /(api[_-]?key|apikey|authorization|bearer|token|secret|password|passwd|cookie|credential|private[_-]?key|gemini|google[_-]?api|openai)/i;

const OMITTED_KEY_PATTERN =
  /^(body|payload|players?.*|staff.*|squad.*|club.*|history|images?|attachments?|liveappcontext|importedfilecontext|prompt|prompts|contents?|messages|file.*|save.*|base64|buffer|arraybuffer)$/i;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

export function shouldOmitKey(key: string): boolean {
  return OMITTED_KEY_PATTERN.test(key.replace(/[_-]/g, ''));
}

const SECRET_ASSIGNMENT_KEY_PATTERN =
  /(?:api[_-]?key|apikey|token|secret|password|passwd|authorization|credential|private[_-]?key)/i;

const EMAIL_PATTERN = /(?<![A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

const REDACTION_HEADROOM = 1024;
const MAX_PRE_REDACTION_LENGTH = 16_384;

function isKeyChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 46 || // .
    code === 45 // -
  );
}

function isWhitespaceChar(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11;
}

function isSecretValueChar(code: number): boolean {
  return (
    !isWhitespaceChar(code) &&
    code !== 34 && // "
    code !== 39 && // '
    code !== 44 && // ,
    code !== 59 && // ;
    code !== 125 // }
  );
}

const MAX_QUOTED_SECRET_VALUE_LENGTH = 512;

/**
 * Linear-time scanner for key[:=]value secret assignments. Scans from each
 * `:` / `=` delimiter so non-secret prefixes (e.g. `Error: GEMINI_API_KEY=...`)
 * never swallow a following secret assignment and adversarial punctuation
 * inputs cannot trigger quadratic regex backtracking.
 */
function redactKeyValueSecrets(text: string): string {
  const len = text.length;
  let result = '';
  let lastEmit = 0;
  let i = 0;

  while (i < len) {
    const ch = text.charCodeAt(i);
    if (ch !== 58 && ch !== 61) {
      i += 1;
      continue;
    }

    let keyEnd = i;
    while (keyEnd > lastEmit && isWhitespaceChar(text.charCodeAt(keyEnd - 1))) {
      keyEnd -= 1;
    }

    let keyQuote = '';
    let emitKeyStart = keyEnd;
    let rawKeyEnd = keyEnd;
    let rawKeyStart = keyEnd;

    if (
      keyEnd > lastEmit &&
      (text.charCodeAt(keyEnd - 1) === 34 || text.charCodeAt(keyEnd - 1) === 39)
    ) {
      const keyQuoteCode = text.charCodeAt(keyEnd - 1);
      rawKeyEnd = keyEnd - 1;
      rawKeyStart = rawKeyEnd;
      while (rawKeyStart > lastEmit && isKeyChar(text.charCodeAt(rawKeyStart - 1))) {
        rawKeyStart -= 1;
      }
      if (
        rawKeyStart === rawKeyEnd ||
        rawKeyStart <= lastEmit ||
        text.charCodeAt(rawKeyStart - 1) !== keyQuoteCode
      ) {
        i += 1;
        continue;
      }
      keyQuote = keyQuoteCode === 34 ? '"' : "'";
      emitKeyStart = rawKeyStart - 1;
    } else {
      while (rawKeyStart > lastEmit && isKeyChar(text.charCodeAt(rawKeyStart - 1))) {
        rawKeyStart -= 1;
      }
      emitKeyStart = rawKeyStart;
    }

    if (rawKeyStart === rawKeyEnd) {
      i += 1;
      continue;
    }

    const key = text.slice(rawKeyStart, rawKeyEnd);
    if (!SECRET_ASSIGNMENT_KEY_PATTERN.test(key)) {
      i += 1;
      continue;
    }

    let valPos = i + 1;
    while (valPos < len && isWhitespaceChar(text.charCodeAt(valPos))) {
      valPos += 1;
    }
    if (valPos >= len) {
      i += 1;
      continue;
    }

    const firstValCode = text.charCodeAt(valPos);
    const quote = firstValCode === 34 ? '"' : firstValCode === 39 ? "'" : '';
    const valStart = quote ? valPos + 1 : valPos;
    let valEnd = valStart;

    if (quote) {
      const limit = Math.min(len, valStart + MAX_QUOTED_SECRET_VALUE_LENGTH);
      while (valEnd < limit) {
        const code = text.charCodeAt(valEnd);
        if (code === 10 || code === 13) {
          break;
        }
        if (code === 92 && valEnd + 1 < limit) {
          const nextCode = text.charCodeAt(valEnd + 1);
          if (nextCode === 10 || nextCode === 13) {
            break;
          }
          valEnd += 2;
          continue;
        }
        if (code === firstValCode) {
          break;
        }
        valEnd += 1;
      }
    } else {
      while (valEnd < len && isSecretValueChar(text.charCodeAt(valEnd))) {
        valEnd += 1;
      }
    }

    if (valEnd - valStart < 4) {
      i += 1;
      continue;
    }

    let matchEnd = valEnd;
    if (quote) {
      if (valEnd >= len || text.charCodeAt(valEnd) !== firstValCode) {
        i += 1;
        continue;
      }
      matchEnd = valEnd + 1;
    }

    const sep = keyQuote ? (ch === 58 ? ':' : '=') : '=';
    result += `${text.slice(lastEmit, emitKeyStart)}${keyQuote}${key}${keyQuote}${sep}${quote}[redacted]${quote}`;
    lastEmit = matchEnd;
    i = matchEnd;
  }

  return lastEmit === 0 ? text : result + text.slice(lastEmit);
}

/**
 * Redacts secrets and identifying save data from free text. It is deliberately
 * conservative: it is better to lose a little diagnostic detail than to copy a
 * key, a save name, an email address or a player name into a report.
 */
export function redactSensitiveText(input: string, maxLength = 4000): string {
  if (typeof input !== 'string' || input.length === 0) return '';

  const boundedMaxLength = Number.isFinite(maxLength) ? Math.max(0, Math.floor(maxLength)) : 4000;
  if (boundedMaxLength === 0) return '';

  const preRedactionLimit = Math.min(
    boundedMaxLength + REDACTION_HEADROOM,
    MAX_PRE_REDACTION_LENGTH,
  );
  let text = input.slice(0, preRedactionLimit);

  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]');

  text = redactKeyValueSecrets(text);

  text = text
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[redacted-key]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[redacted-key]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[redacted-key]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[redacted-key]')
    .replace(
      /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
      '[redacted-jwt]',
    );

  text = text.replace(EMAIL_PATTERN, '[redacted-email]');

  text = text
    .replace(/"[^\s"/\\:;,\n\r]{1,80}(?: [^\s"/\\:;,\n\r]{1,40}){1,12}\.fm"/gi, '"<save-file>"')
    .replace(/'[^\s'/\\:;,\n\r]{1,80}(?: [^\s'/\\:;,\n\r]{1,40}){1,12}\.fm'/gi, "'<save-file>'")
    .replace(
      /([/\\])[^\s"'/\\:;,\n\r]{1,80}(?: [^\s"'/\\:;,\n\r]{1,40}){1,12}\.fm\b/gi,
      '$1<save-file>',
    )
    .replace(/\b[\w.'()-]{1,120}\.fm\b/gi, '<save-file>');

  text = text
    .replace(
      /"[^\s"/\\:;,\n\r]{1,80}(?: [^\s"/\\:;,\n\r]{1,40}){1,12}\.(?:csv|html|htm|rtf|txt|fmf|acspr|dcspr|afkspr|dfkspr|tispr)"/gi,
      '"<export-file>"',
    )
    .replace(
      /'[^\s'/\\:;,\n\r]{1,80}(?: [^\s'/\\:;,\n\r]{1,40}){1,12}\.(?:csv|html|htm|rtf|txt|fmf|acspr|dcspr|afkspr|dfkspr|tispr)'/gi,
      "'<export-file>'",
    )
    .replace(
      /([/\\])[^\s"'/\\:;,\n\r]{1,80}(?: [^\s"'/\\:;,\n\r]{1,40}){1,12}\.(?:csv|html|htm|rtf|txt|fmf|acspr|dcspr|afkspr|dfkspr|tispr)\b/gi,
      '$1<export-file>',
    )
    .replace(
      /\b[\w.'()-]{1,120}\.(?:csv|html|htm|rtf|txt|fmf|acspr|dcspr|afkspr|dfkspr|tispr)\b/gi,
      '<export-file>',
    );

  text = text
    .replace(/"[^\s"/\\:;,\n\r]{1,80}(?: [^\s"/\\:;,\n\r]{1,40}){1,12}\.json"/gi, '"<backup-file>"')
    .replace(/'[^\s'/\\:;,\n\r]{1,80}(?: [^\s'/\\:;,\n\r]{1,40}){1,12}\.json'/gi, "'<backup-file>'")
    .replace(
      /([/\\])[^\s"'/\\:;,\n\r]{1,80}(?: [^\s"'/\\:;,\n\r]{1,40}){1,12}\.json\b/gi,
      '$1<backup-file>',
    )
    .replace(/\b[\w.'()-]{1,120}\.json\b/gi, '<backup-file>');

  text = text
    .replace(
      /"[^\s"/\\:;,\n\r]{1,80}(?: [^\s"/\\:;,\n\r]{1,40}){1,12}\.(?:png|jpg|jpeg|webp|gif|heic)"/gi,
      '"<image-file>"',
    )
    .replace(
      /'[^\s'/\\:;,\n\r]{1,80}(?: [^\s'/\\:;,\n\r]{1,40}){1,12}\.(?:png|jpg|jpeg|webp|gif|heic)'/gi,
      "'<image-file>'",
    )
    .replace(
      /([/\\])[^\s"'/\\:;,\n\r]{1,80}(?: [^\s"'/\\:;,\n\r]{1,40}){1,12}\.(?:png|jpg|jpeg|webp|gif|heic)\b/gi,
      '$1<image-file>',
    )
    .replace(/\b[\w.'()-]{1,120}\.(?:png|jpg|jpeg|webp|gif|heic)\b/gi, '<image-file>');

  text = text.replace(
    /\b(player|staff|person|manager|target|club|team)\s+["'][^"'\n]{2,80}["']/gi,
    '$1 "<redacted>"',
  );

  text = text.replace(
    /(["']?)\b((?:club|team|player|manager|staff)(?:[_-]?name)?)\b\1\s*[:=]\s*(?:"[^"\n]{1,80}"|'[^'\n]{1,80}'|[^\s,;}\]":=\n]{2,40}(?:[ \t]+(?![A-Za-z0-9_.-]+\s*[:=])[^\s,;}\]":=\n]{2,30}){0,3})/gi,
    (_match, quote: string, key: string) =>
      quote ? `${quote}${key}${quote}:"<redacted>"` : `${key}=<redacted>`,
  );

  text = text
    .replace(/\/(?:home|Users)\/[^/\s"']+/gi, '/<user>')
    .replace(/(?:[A-Za-z]:)?(\\{1,2})Users\1[^\\/\s"']+/gi, (match, sep: string) => {
      const prefix = match.charCodeAt(1) === 58 ? match.slice(0, 2) : '';
      return `${prefix}${sep}<user>`;
    });

  text = text.replace(/(^|[\s"'(=:,[{])\/(?:app|opt|tmp|var)\/[^\s"'),;\]}]+/g, '$1<server-path>');

  text = text.replace(/([?&]share=)[A-Za-z0-9_-]+={0,2}/gi, '$1[redacted]');

  text = text.replace(/\b[A-Za-z0-9+/]{200,}={0,2}\b/g, '[redacted-blob]');
  text = text.replace(
    /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{200,}={0,2}(?![A-Za-z0-9_-])/g,
    '[redacted-blob]',
  );

  return text.slice(0, boundedMaxLength);
}

/**
 * Recursively redacts a log payload. Payload-shaped keys are dropped entirely
 * so a caller cannot accidentally attach a save, squad list or prompt.
 */
export function redactForLog(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSensitiveText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 4) return '[redacted-depth]';
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactForLog(item, depth + 1));
  }
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
      if (shouldOmitKey(key)) {
        output[key] = '[omitted]';
      } else if (isSensitiveKey(key)) {
        output[key] = '[redacted]';
      } else {
        output[key] = redactForLog(entry, depth + 1);
      }
    }
    return output;
  }
  return String(value);
}

export const SAFE_ERROR_CONTEXT_KEYS: ReadonlySet<string> = new Set([
  'scope',
  'route',
  'tab',
  'operation',
  'stage',
  'status',
  'statuscode',
  'httpstatus',
  'code',
  'errorcode',
  'component',
  'filetype',
  'savesizebucket',
  'requestid',
  'durationms',
  'benchmarkid',
  'transport',
  'mode',
]);

export type SafeErrorContextValue = string | number | boolean | null;

export interface SanitizedErrorDetails {
  name: string;
  message: string;
  stack?: string;
}

export function sanitizeErrorText(value: unknown, maxLength = 1200): string {
  if (typeof value !== 'string') return '';
  return redactSensitiveText(value, maxLength);
}

export function sanitizeErrorPath(value: unknown, maxLength = 200, fallback = ''): string {
  return sanitizeErrorText(value, maxLength).split(/[?#]/)[0] || fallback;
}

export function normalizeErrorDetails(error: unknown): SanitizedErrorDetails {
  const fallbackMessage = 'A non-Error value was thrown. Payload omitted.';
  if (typeof error === 'string') {
    return { name: 'Error', message: sanitizeErrorText(error, 1200) || 'No error message.' };
  }
  if (error instanceof Error || (error && typeof error === 'object')) {
    const record = error as Record<string, unknown>;
    const isErr = error instanceof Error;
    const includeStack = isErr ? Boolean(record.stack) : typeof record.stack === 'string';
    return {
      name: sanitizeErrorText(record.name, 80) || 'Error',
      message:
        sanitizeErrorText(record.message, 1200) || (isErr ? 'No error message.' : fallbackMessage),
      ...(includeStack ? { stack: redactSensitiveText(record.stack as string, 6000) } : {}),
    };
  }
  return { name: 'Error', message: fallbackMessage };
}

export function sanitizeErrorContext(value: unknown): Record<string, SafeErrorContextValue> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const output: Record<string, SafeErrorContextValue> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!SAFE_ERROR_CONTEXT_KEYS.has(key.toLowerCase())) continue;
    if (entry === null || typeof entry === 'boolean') {
      output[key] = entry;
    } else if (typeof entry === 'number' && Number.isFinite(entry)) {
      output[key] = entry;
    } else if (typeof entry === 'string') {
      output[key] = sanitizeErrorText(entry, 200);
    }
  }
  return output;
}
