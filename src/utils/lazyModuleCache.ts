/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { createElement, lazy, type ComponentType, type LazyExoticComponent } from 'react';

export type LazyFaultKind = 'module' | 'component';

export interface LazyFaultContext {
  kind: LazyFaultKind;
  key?: string;
}

export interface LazyFaultRule {
  kind?: LazyFaultKind;
  key?: string;
  match?: (context: LazyFaultContext) => boolean;
  error?: Error | (() => Error);
  times?: number;
}

interface ActiveLazyFaultRule extends LazyFaultRule {
  remaining: number;
}

const activeFaultRules: ActiveLazyFaultRule[] = [];
let faultCacheEpoch = 0;

function matchesFaultRule(rule: ActiveLazyFaultRule, context: LazyFaultContext): boolean {
  if (rule.kind && rule.kind !== context.kind) return false;
  if (rule.key !== undefined && rule.key !== context.key) return false;
  if (rule.match && !rule.match(context)) return false;
  return true;
}

function consumeMatchingFault(context: LazyFaultContext): Error | null {
  if (activeFaultRules.length === 0) return null;
  for (let i = 0; i < activeFaultRules.length; i += 1) {
    const rule = activeFaultRules[i];
    if (!matchesFaultRule(rule, context)) continue;
    rule.remaining -= 1;
    if (rule.remaining <= 0) {
      activeFaultRules.splice(i, 1);
    }
    if (typeof rule.error === 'function') {
      return rule.error();
    }
    return (
      rule.error ??
      new Error(`Simulated lazy chunk failure${context.key ? `: ${context.key}` : ''}`)
    );
  }
  return null;
}

/**
 * Test-only hook to simulate rejected dynamic imports or lazy component chunks
 * without modifying production component props. Always pair with
 * `resetLazyModuleFaults()` inside a `finally` block because `scripts/run-tests.mjs`
 * shares Node processes across tests.
 */
export function injectLazyModuleFault(rule: LazyFaultRule): () => void {
  const remaining = rule.times === undefined ? 1 : rule.times;
  const activeRule: ActiveLazyFaultRule = { ...rule, remaining };
  if (remaining > 0) {
    activeFaultRules.push(activeRule);
  }
  faultCacheEpoch += 1;
  return () => {
    const idx = activeFaultRules.indexOf(activeRule);
    if (idx !== -1) {
      activeFaultRules.splice(idx, 1);
    }
    faultCacheEpoch += 1;
  };
}

/**
 * Clears all active test-only fault rules and invalidates cached lazy wrappers
 * so subsequent tests in shared workers start cleanly.
 */
export function resetLazyModuleFaults(): void {
  activeFaultRules.length = 0;
  faultCacheEpoch += 1;
}

export interface LazyModuleLoader<T> {
  load: () => Promise<T>;
  reset: () => void;
}

/**
 * Deduplicates in-flight lazy module loads, caches resolved modules for the
 * session, and evicts rejected promises using promise-identity comparison so a
 * stale rejection never clears a newer retry attempt.
 */
export function createLazyModuleLoader<T>(
  loader: () => Promise<T>,
  key?: string,
): LazyModuleLoader<T> {
  let cachedPromise: Promise<T> | null = null;
  let cachedEpoch = faultCacheEpoch;

  const load = (): Promise<T> => {
    if (cachedEpoch !== faultCacheEpoch) {
      cachedPromise = null;
      cachedEpoch = faultCacheEpoch;
    }
    const injectedError = consumeMatchingFault({ kind: 'module', key });
    if (injectedError) {
      cachedPromise = null;
      return Promise.reject(injectedError);
    }
    if (!cachedPromise) {
      let rawPromise: Promise<T>;
      try {
        rawPromise = Promise.resolve(loader());
      } catch (err) {
        return Promise.reject(err);
      }
      const pending = rawPromise.catch((err) => {
        if (cachedPromise === pending) {
          cachedPromise = null;
        }
        throw err;
      });
      cachedPromise = pending;
    }
    return cachedPromise;
  };

  const reset = (): void => {
    cachedPromise = null;
  };

  return { load, reset };
}

/**
 * Wraps `React.lazy` so a rejected dynamic import (or synchronous throw inside
 * `loader`) evicts the cached lazy wrapper. When an error boundary retries
 * (`Reload View`), a fresh `React.lazy` wrapper is created and `loader()` is
 * re-invoked cleanly. Once resolved, the wrapper remains cached so re-renders
 * never remount the component.
 */
type RetryableLazyProps<T> = T extends ComponentType<infer P> ? P : never;

export function createRetryableLazy<T>(
  loader: () => Promise<{ default: T }>,
  key?: string,
): ComponentType<RetryableLazyProps<T>> {
  type Props = RetryableLazyProps<T>;
  let currentLazy: LazyExoticComponent<ComponentType<Props>> | null = null;
  let currentEpoch = faultCacheEpoch;

  const getLazy = (): LazyExoticComponent<ComponentType<Props>> => {
    if (currentEpoch !== faultCacheEpoch) {
      currentLazy = null;
      currentEpoch = faultCacheEpoch;
    }
    if (!currentLazy) {
      const createdLazy = lazy(() => {
        const injectedError = consumeMatchingFault({ kind: 'component', key });
        if (injectedError) {
          if (currentLazy === createdLazy) {
            currentLazy = null;
          }
          return Promise.reject(injectedError);
        }
        let rawPromise: Promise<{ default: T }>;
        try {
          rawPromise = loader();
        } catch (err: unknown) {
          if (currentLazy === createdLazy) {
            currentLazy = null;
          }
          return Promise.reject(err);
        }
        rawPromise.catch(() => {
          if (currentLazy === createdLazy) {
            currentLazy = null;
          }
        });
        return rawPromise as unknown as Promise<{ default: ComponentType<Props> }>;
      });
      currentLazy = createdLazy;
    }
    return currentLazy;
  };

  function RetryableLazy(props: Props) {
    return createElement(
      getLazy() as unknown as ComponentType<Record<string, unknown>>,
      props as unknown as Record<string, unknown>,
    );
  }

  return RetryableLazy;
}
