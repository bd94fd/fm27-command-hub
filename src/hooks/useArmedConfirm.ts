/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef } from 'react';
import {
  useInlineConfirm,
  type InlineConfirmCancelOptions,
  type InlineConfirmStatusRegionProps,
  type UseInlineConfirmOptions,
} from './useInlineConfirm';

export const DEFAULT_ARMED_CONFIRM_TIMEOUT_MS: number | null = null;

export type ArmedConfirmStatusRegionProps = InlineConfirmStatusRegionProps;
export type ArmedConfirmCancelOptions = InlineConfirmCancelOptions;

export interface UseArmedConfirmOptions extends Omit<
  UseInlineConfirmOptions<true>,
  'armedMessage'
> {
  /** Optional automatic disarm timeout in milliseconds (default null = untimed for WCAG 2.2 SC 2.2.1). */
  timeoutMs?: number | null;
  /** Announcement emitted when confirmation arms. */
  armedMessage?: string;
}

export interface UseArmedConfirmResult {
  armed: boolean;
  arm: () => void;
  cancel: (options?: ArmedConfirmCancelOptions) => void;
  confirm: (onConfirm?: () => void, message?: string) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  confirmRef: React.RefObject<HTMLButtonElement | null>;
  cancelRef: React.RefObject<HTMLButtonElement | null>;
  statusMessage: string;
  statusRegionProps: ArmedConfirmStatusRegionProps;
}

/**
 * Reusable armed-confirmation guardrail hook (R580).
 *
 * Composes `useInlineConfirm` (focus transfer, capture-phase Escape dismissal,
 * polite status region) with an untimed default (WCAG 2.2 SC 2.2.1), optional
 * opt-in `timeoutMs` with focus-safe expiry, and full timer/listener cleanup on unmount.
 */
export function useArmedConfirm(options: UseArmedConfirmOptions = {}): UseArmedConfirmResult {
  const { timeoutMs = DEFAULT_ARMED_CONFIRM_TIMEOUT_MS, ...inlineOptions } = options;
  const inline = useInlineConfirm<true>(inlineOptions);
  const { armed, arm: armInline, cancel: cancelInline, complete } = inline;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const arm = useCallback(() => {
    clearTimer();
    armInline(true);
  }, [armInline, clearTimer]);

  const cancel = useCallback(
    (cancelOptions?: ArmedConfirmCancelOptions) => {
      clearTimer();
      cancelInline(cancelOptions);
    },
    [cancelInline, clearTimer],
  );

  const confirm = useCallback(
    (onConfirm?: () => void, message?: string) => {
      clearTimer();
      complete(message);
      onConfirm?.();
    },
    [clearTimer, complete],
  );

  // Auto-disarm after opt-in timeoutMs when armed; always clear on disarm or unmount.
  useEffect(() => {
    if (!armed || timeoutMs === null || timeoutMs <= 0) {
      clearTimer();
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const confirmEl = inline.confirmRef.current;
      const cancelEl = cancelRef.current;
      const isFocusInsideArmed = Boolean(
        activeEl &&
        ((confirmEl && (activeEl === confirmEl || confirmEl.contains(activeEl))) ||
          (cancelEl && (activeEl === cancelEl || cancelEl.contains(activeEl))) ||
          (!cancelEl && confirmEl?.parentElement?.contains(activeEl))),
      );
      cancelInline({ restoreFocus: isFocusInsideArmed });
    }, timeoutMs);
    return clearTimer;
  }, [armed, timeoutMs, cancelInline, clearTimer, inline.confirmRef]);

  return {
    armed,
    arm,
    cancel,
    confirm,
    triggerRef: inline.triggerRef,
    confirmRef: inline.confirmRef,
    cancelRef,
    statusMessage: inline.statusMessage,
    statusRegionProps: inline.statusRegionProps,
  };
}
