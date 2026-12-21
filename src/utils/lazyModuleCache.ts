/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { createElement, lazy, type ComponentType, type LazyExoticComponent } from 'react';

export interface LazyModuleLoader<T> {
  load: () => Promise<T>;
  reset: () => void;
}

/**
 * Deduplicates in-flight lazy module loads, caches resolved modules for the
 * session, and evicts rejected promises using promise-identity comparison so a
 * stale rejection never clears a newer retry attempt.
 */
export function createLazyModuleLoader<T>(loader: () => Promise<T>): LazyModuleLoader<T> {
  let cachedPromise: Promise<T> | null = null;

  const load = (): Promise<T> => {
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
): ComponentType<RetryableLazyProps<T>> {
  type Props = RetryableLazyProps<T>;
  let currentLazy: LazyExoticComponent<ComponentType<Props>> | null = null;

  const getLazy = (): LazyExoticComponent<ComponentType<Props>> => {
    if (!currentLazy) {
      const createdLazy = lazy(() => {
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
