import { useCallback, useEffect, useRef } from 'react';
import { useCurrency } from '../context/CurrencyContext';
import type { CurrencySymbol } from '../utils/formatting';

export interface UseCancellableAiRequestOptions {
  /**
   * Key representing the active club, save, or snapshot-pair scope.
   * When this value changes, any in-flight request is aborted, the request
   * epoch advances, and `onContextReset` is invoked.
   */
  contextKey?: string;
  /** Called when `contextKey` changes to clear view-scoped AI state. */
  onContextReset?: () => void;
}

export interface CancellableAiRequestHandle {
  signal: AbortSignal;
  epoch: number;
  isCurrent: () => boolean;
}

export interface UseCancellableAiRequestResult {
  currencySymbol: CurrencySymbol;
  beginRequest: () => CancellableAiRequestHandle;
  cancel: () => void;
}

/**
 * Returns true when an error represents a client-initiated fetch abort
 * (DOMException or Error with `name === 'AbortError'`).
 */
export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: unknown }).name === 'AbortError';
}

/**
 * Shared client request-lifecycle hook for AI endpoints (`/api/fm27/match-debrief`,
 * `/api/fm27/journey-report`, etc.). Manages `AbortController` lifecycles,
 * monotonic request-epoch tokens, active-save `currencySymbol` lookup via
 * `useCurrency()`, context-key resets, and automatic unmount cancellation.
 */
export function useCancellableAiRequest(
  options: UseCancellableAiRequestOptions = {},
): UseCancellableAiRequestResult {
  const { contextKey, onContextReset } = options;
  const { currencySymbol } = useCurrency();

  const abortControllerRef = useRef<AbortController | null>(null);
  const epochRef = useRef(0);
  const isMountedRef = useRef(true);
  const prevContextKeyRef = useRef<string | undefined>(contextKey);
  const onContextResetRef = useRef(onContextReset);
  onContextResetRef.current = onContextReset;

  const cancel = useCallback(() => {
    epochRef.current += 1;
    const controller = abortControllerRef.current;
    abortControllerRef.current = null;
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
  }, []);

  const beginRequest = useCallback((): CancellableAiRequestHandle => {
    cancel();
    const epoch = epochRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    return {
      signal: controller.signal,
      epoch,
      isCurrent: () =>
        isMountedRef.current && epochRef.current === epoch && !controller.signal.aborted,
    };
  }, [cancel]);

  useEffect(() => {
    if (contextKey !== prevContextKeyRef.current) {
      prevContextKeyRef.current = contextKey;
      cancel();
      onContextResetRef.current?.();
    }
  }, [contextKey, cancel]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cancel();
    };
  }, [cancel]);

  return {
    currencySymbol,
    beginRequest,
    cancel,
  };
}
