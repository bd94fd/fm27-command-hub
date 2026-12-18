/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared detection for benign browser ResizeObserver loop notifications so
 * Sentry, global window error listeners, and deferred startup error handlers
 * ignore layout-pass warnings without dropping real runtime errors.
 */

export const RESIZE_OBSERVER_LOOP_ERROR_PATTERNS: readonly RegExp[] = [
  /ResizeObserver loop completed with undelivered notifications\.?/i,
  /ResizeObserver loop limit exceeded/i,
];

function extractErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return '';
}

export function isBenignResizeObserverError(error: unknown): boolean {
  const message = extractErrorMessage(error);
  if (!message) return false;
  return RESIZE_OBSERVER_LOOP_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}
