/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-dependency Sentry release identifier normalizer shared across
 * Vite builds (`vite.config.ts`), the Node.js server (`server/config.ts`),
 * and browser telemetry (`src/utils/telemetry.ts`).
 */

export const SAFE_SENTRY_RELEASE_RE = /^[0-9A-Za-z._-]{1,32}$/;
export const GIT_SHA_RE = /^[0-9a-f]{40}$/i;

export function normalizeSentryRelease(rawValue: unknown): string | undefined {
  if (typeof rawValue !== 'string') return undefined;
  const trimmed = rawValue.trim();
  if (!trimmed) return undefined;
  if (GIT_SHA_RE.test(trimmed)) {
    return trimmed.slice(0, 12).toLowerCase();
  }
  if (SAFE_SENTRY_RELEASE_RE.test(trimmed)) {
    return trimmed;
  }
  const sanitized = trimmed
    .replace(/[^0-9A-Za-z._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return sanitized.length > 0 && SAFE_SENTRY_RELEASE_RE.test(sanitized) ? sanitized : undefined;
}
