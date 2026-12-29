/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared deterministic synchronization helpers for unit and integration tests.
 * Lives under `src/testUtils/` so `scripts/run-tests.mjs` excludes it from V8 coverage totals.
 */

import {
  DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS,
  DEFAULT_DOM_ASYNC_TIMEOUT_MS,
  resolveDomAsyncTimeoutMs,
} from './timingGuardrail.ts';

export interface Deferred<T = void> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
  readonly isSettled: () => boolean;
}

export function createDeferred<T = void>(): Deferred<T> {
  let settled = false;
  let resolveFn!: (value: T | PromiseLike<T>) => void;
  let rejectFn!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = (value) => {
      settled = true;
      resolve(value);
    };
    rejectFn = (reason) => {
      settled = true;
      reject(reason);
    };
  });
  return {
    promise,
    resolve: resolveFn,
    reject: rejectFn,
    isSettled: () => settled,
  };
}

export async function flushMicrotasks(turns = 4): Promise<void> {
  const count = Math.max(1, Math.floor(turns));
  for (let i = 0; i < count; i += 1) {
    await Promise.resolve();
  }
}

export function yieldToEventLoop(): Promise<void> {
  if (typeof setImmediate === 'function') {
    return new Promise((resolve) => {
      setImmediate(resolve);
    });
  }
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export interface WaitForConditionOptions {
  /** Base timeout in milliseconds for non-coverage runs. */
  timeoutMs?: number;
  /** Minimum timeout in milliseconds when V8 coverage instrumentation is active. */
  coverageTimeoutMs?: number;
  /** Optional diagnostic message included when the condition times out. */
  message?: string;
}

/**
 * Polls `predicate` across event-loop turns until it returns truthy or the
 * coverage-aware timeout expires. Uses zero-delay event-loop yields instead of
 * arbitrary wall-clock `setTimeout(..., N)` sleeps.
 */
export async function waitForCondition(
  predicate: () => boolean | Promise<boolean>,
  options: WaitForConditionOptions = {},
): Promise<void> {
  const effectiveTimeoutMs = resolveDomAsyncTimeoutMs(
    options.timeoutMs ?? DEFAULT_DOM_ASYNC_TIMEOUT_MS,
    options.coverageTimeoutMs ?? DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS,
  );
  const startMs = performance.now();
  let lastError: unknown = null;

  while (true) {
    try {
      const matched = await predicate();
      if (matched) {
        return;
      }
      lastError = null;
    } catch (err) {
      lastError = err;
    }

    if (performance.now() - startMs >= effectiveTimeoutMs) {
      const base = options.message ?? `Condition not met within ${effectiveTimeoutMs}ms`;
      if (lastError instanceof Error) {
        throw new Error(`${base} (last error: ${lastError.message})`, {
          cause: lastError,
        });
      }
      throw new Error(base);
    }

    await yieldToEventLoop();
  }
}
