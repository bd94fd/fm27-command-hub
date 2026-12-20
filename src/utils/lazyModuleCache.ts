/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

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
