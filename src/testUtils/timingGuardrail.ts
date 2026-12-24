/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared coverage-aware timing guardrail helpers for unit and component tests (R722).
 * Lives under `src/testUtils/` so `scripts/run-tests.mjs` excludes it from V8 coverage totals.
 */

import assert from 'node:assert/strict';

export const DEFAULT_CI_SAFE_GUARDRAIL_MS = 2000;
export const DEFAULT_COVERAGE_GUARDRAIL_MS = 4000;
export const DEFAULT_DOM_ASYNC_TIMEOUT_MS = 3000;
export const DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS = 15000;

export function isCoverageInstrumentedRun(): boolean {
  return (
    Boolean(process.env.NODE_V8_COVERAGE) ||
    process.execArgv.some((arg) => arg.includes('coverage'))
  );
}

export function resolveDomAsyncTimeoutMs(
  defaultMs: number = DEFAULT_DOM_ASYNC_TIMEOUT_MS,
  coverageMs: number = DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS,
): number {
  if (!isCoverageInstrumentedRun()) {
    return defaultMs;
  }
  return Math.max(defaultMs, coverageMs);
}

export function resolveTimingGuardrailMs(
  budgetMs: number = DEFAULT_CI_SAFE_GUARDRAIL_MS,
  coverageBudgetMs?: number,
): number {
  if (!isCoverageInstrumentedRun()) {
    return budgetMs;
  }
  if (coverageBudgetMs !== undefined) {
    return Math.max(budgetMs, coverageBudgetMs);
  }
  return Math.max(budgetMs * 2, DEFAULT_COVERAGE_GUARDRAIL_MS);
}

export interface SyncTimingGuardrailOptions<T> {
  label: string;
  run: () => T;
  warmup?: () => void;
  budgetMs?: number;
  coverageBudgetMs?: number;
}

export interface AsyncTimingGuardrailOptions<T> {
  label: string;
  run: () => Promise<T>;
  warmup?: () => Promise<void> | void;
  budgetMs?: number;
  coverageBudgetMs?: number;
}

export interface TimingGuardrailResult<T> {
  result: T;
  elapsedMs: number;
  budgetMs: number;
  isCoverage: boolean;
}

export function measureWithGuardrail<T>(
  options: SyncTimingGuardrailOptions<T>,
): TimingGuardrailResult<T> {
  const { label, run, warmup, budgetMs = DEFAULT_CI_SAFE_GUARDRAIL_MS, coverageBudgetMs } = options;
  warmup?.();
  const isCoverage = isCoverageInstrumentedRun();
  const effectiveBudgetMs = resolveTimingGuardrailMs(budgetMs, coverageBudgetMs);
  const startMs = performance.now();
  const result = run();
  const elapsedMs = performance.now() - startMs;
  assert.ok(
    elapsedMs < effectiveBudgetMs,
    `Expected ${label} within CI-safe guardrail (<${effectiveBudgetMs}ms${isCoverage ? ', V8 coverage' : ''}), took ${elapsedMs.toFixed(1)}ms`,
  );
  return { result, elapsedMs, budgetMs: effectiveBudgetMs, isCoverage };
}

export async function measureAsyncWithGuardrail<T>(
  options: AsyncTimingGuardrailOptions<T>,
): Promise<TimingGuardrailResult<T>> {
  const { label, run, warmup, budgetMs = DEFAULT_CI_SAFE_GUARDRAIL_MS, coverageBudgetMs } = options;
  if (warmup) {
    await warmup();
  }
  const isCoverage = isCoverageInstrumentedRun();
  const effectiveBudgetMs = resolveTimingGuardrailMs(budgetMs, coverageBudgetMs);
  const startMs = performance.now();
  const result = await run();
  const elapsedMs = performance.now() - startMs;
  assert.ok(
    elapsedMs < effectiveBudgetMs,
    `Expected ${label} within CI-safe guardrail (<${effectiveBudgetMs}ms${isCoverage ? ', V8 coverage' : ''}), took ${elapsedMs.toFixed(1)}ms`,
  );
  return { result, elapsedMs, budgetMs: effectiveBudgetMs, isCoverage };
}
