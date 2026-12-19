/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared boolean preference pub/sub channel (with guarded CustomEvent
 * dispatch) and lazy one-shot subscription helper for `hub-shared-storage`.
 */

export interface BooleanPreferenceChannel {
  subscribe(listener: () => void): () => void;
  notify(): void;
  emit(enabled: boolean): void;
  clear(): void;
}

export function createBooleanPreferenceChannel(eventName: string): BooleanPreferenceChannel {
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify,
    emit(enabled: boolean): void {
      notify();
      if (
        typeof window !== 'undefined' &&
        typeof window.dispatchEvent === 'function' &&
        typeof CustomEvent !== 'undefined'
      ) {
        window.dispatchEvent(new CustomEvent(eventName, { detail: { enabled } }));
      }
    },
    clear(): void {
      listeners.clear();
    },
  };
}

export interface LazySubscription {
  ensure(): void;
  reset(): void;
}

export function createLazySubscription(subscribe: () => () => void): LazySubscription {
  let unsubscribe: (() => void) | null = null;

  return {
    ensure(): void {
      if (unsubscribe) return;
      unsubscribe = subscribe();
    },
    reset(): void {
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
