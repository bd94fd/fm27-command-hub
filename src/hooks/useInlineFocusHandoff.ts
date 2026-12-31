/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface InlineFocusRequest {
  /** Ordered list of registered target keys to try first. */
  keys?: readonly string[];
  /** Optional fallback ref used when none of `keys` resolve to a focusable element. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

export interface UseInlineFocusHandoffOptions {
  /** Optional default fallback ref used when no target key resolves. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
  /** When false, pending requests are cleared and no focus is moved. Defaults to true. */
  enabled?: boolean;
}

export interface InlineFocusHandoff {
  /** Returns a stable ref callback registering a keyed focus target. */
  registerTarget: (key: string) => (node: HTMLElement | null) => void;
  /** Queues a post-commit focus transition to a target key, candidate key list, or request object. */
  requestFocus: (target: string | readonly string[] | InlineFocusRequest) => void;
  /** Clears any queued focus transition without moving focus. */
  clearPendingFocus: () => void;
}

/**
 * Assigns a DOM node to either a callback ref or a mutable ref object.
 */
export function assignRef<T>(ref: React.Ref<T> | undefined, node: T | null): void {
  if (typeof ref === 'function') {
    ref(node);
  } else if (ref) {
    ref.current = node;
  }
}

/**
 * Checks whether an element is currently mounted, enabled, and visible enough to
 * accept keyboard focus without dropping to `document.body`.
 */
export function isFocusableTarget(el: HTMLElement | null | undefined): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  if ('disabled' in el && Boolean((el as HTMLButtonElement).disabled)) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.hidden) return false;
  if (typeof el.closest === 'function' && el.closest('[hidden], [aria-hidden="true"]')) {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return typeof el.focus === 'function';
}

/**
 * Computes the ordered neighbor keys (`[next, prev]`) for focus restoration
 * after removing `removedKey` from an ordered list.
 */
export function resolveNeighborFocusKeys(
  orderedKeys: readonly string[],
  removedKey: string,
  keyPrefix = '',
): string[] {
  const index = orderedKeys.indexOf(removedKey);
  if (index === -1) return [];
  const candidates: string[] = [];
  if (index + 1 < orderedKeys.length) {
    candidates.push(`${keyPrefix}${orderedKeys[index + 1]}`);
  }
  if (index - 1 >= 0) {
    candidates.push(`${keyPrefix}${orderedKeys[index - 1]}`);
  }
  return candidates;
}

function normalizeFocusRequest(
  target: string | readonly string[] | InlineFocusRequest,
): InlineFocusRequest {
  if (typeof target === 'string') {
    return { keys: [target] };
  }
  if (Array.isArray(target)) {
    return { keys: target };
  }
  return target as InlineFocusRequest;
}

/**
 * Coordinates post-commit keyboard focus handoff across inline UI state swaps
 * (e.g. inline rename forms, row deletion, or two-step remove confirmation).
 * Runs synchronously in a layout effect after React commits DOM changes so
 * focus lands before modal `onFocusOut` recovery timers can steal it.
 */
export function useInlineFocusHandoff({
  fallbackRef,
  enabled = true,
}: UseInlineFocusHandoffOptions = {}): InlineFocusHandoff {
  const targetsRef = useRef<Map<string, HTMLElement>>(new Map());
  const refCallbacksRef = useRef<Map<string, (node: HTMLElement | null) => void>>(new Map());
  const pendingRequestRef = useRef<InlineFocusRequest | null>(null);
  const [, setRequestVersion] = useState(0);

  const registerTarget = useCallback((key: string) => {
    let callback = refCallbacksRef.current.get(key);
    if (!callback) {
      callback = (node: HTMLElement | null) => {
        if (node) {
          targetsRef.current.set(key, node);
        } else {
          targetsRef.current.delete(key);
        }
      };
      refCallbacksRef.current.set(key, callback);
    }
    return callback;
  }, []);

  const clearPendingFocus = useCallback(() => {
    pendingRequestRef.current = null;
  }, []);

  const requestFocus = useCallback((target: string | readonly string[] | InlineFocusRequest) => {
    pendingRequestRef.current = normalizeFocusRequest(target);
    setRequestVersion((version) => version + 1);
  }, []);

  useIsomorphicLayoutEffect(() => {
    if (!enabled) {
      pendingRequestRef.current = null;
      return;
    }
    const pending = pendingRequestRef.current;
    if (!pending) return;

    const keys = pending.keys ?? [];
    for (const key of keys) {
      const candidate = targetsRef.current.get(key);
      if (isFocusableTarget(candidate)) {
        pendingRequestRef.current = null;
        candidate.focus();
        return;
      }
    }

    const fallback = pending.fallbackRef?.current ?? fallbackRef?.current ?? null;
    if (isFocusableTarget(fallback)) {
      pendingRequestRef.current = null;
      fallback.focus();
    }
  });

  return useMemo(
    () => ({
      registerTarget,
      requestFocus,
      clearPendingFocus,
    }),
    [registerTarget, requestFocus, clearPendingFocus],
  );
}
